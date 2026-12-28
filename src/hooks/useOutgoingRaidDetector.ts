import { useEffect, useRef } from 'react';
import {
  buildHermesRaidSubscribeFrame,
  normalizeRaidLogin,
  parseEventSubRaidNotification,
  parseHermesRaidMessage,
  shouldFollowOutgoingRaid,
  type OutgoingRaidTarget,
} from '../utils/twitchRaid';
import { logOperationError } from '../utils/errorLogger';

interface UseOutgoingRaidDetectorOptions {
  channelLogin: string | null | undefined;
  isVod: boolean;
  oauthSessionToken: string | null;
  onOutgoingRaid: (target: OutgoingRaidTarget) => void;
}

interface RaidConfigResponse {
  login?: string;
  channelId?: string | null;
  publicWebClientId?: string;
  eventSubReady?: boolean;
}

function makeClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Watches the currently playing live channel for outgoing raids.
 * Uses official Twitch EventSub (`channel.raid` with `from_broadcaster_user_id`)
 * via server-proxied subscription when signed in, and falls back to Twitch's
 * public Hermes WebSocket (`raid.<channelId>` -> `raid_go_v2`) when anonymous
 * or if EventSub subscription is unavailable.
 */
export function useOutgoingRaidDetector({
  channelLogin,
  isVod,
  oauthSessionToken,
  onOutgoingRaid,
}: UseOutgoingRaidDetectorOptions) {
  const onOutgoingRaidRef = useRef(onOutgoingRaid);
  onOutgoingRaidRef.current = onOutgoingRaid;

  const lastFollowedRef = useRef<{ fromLogin: string; toLogin: string; atMs: number } | null>(null);

  useEffect(() => {
    const cleanLogin = normalizeRaidLogin(channelLogin);
    if (!cleanLogin || isVod) return undefined;

    let cancelled = false;
    let activeSocket: WebSocket | null = null;
    let hermesPingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    const abortController = new AbortController();

    const clearTimers = () => {
      if (hermesPingTimer !== null) {
        window.clearInterval(hermesPingTimer);
        hermesPingTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSocket = () => {
      const sock = activeSocket;
      activeSocket = null;
      if (sock) {
        try {
          if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
            sock.close();
          }
        } catch {
          // ignore close errors
        }
      }
    };

    const emitRaid = (target: OutgoingRaidTarget) => {
      if (cancelled) return;
      const now = Date.now();
      if (!shouldFollowOutgoingRaid(target, lastFollowedRef.current, now)) {
        return;
      }
      lastFollowedRef.current = {
        fromLogin: target.fromLogin,
        toLogin: target.toLogin,
        atMs: now,
      };
      onOutgoingRaidRef.current(target);
    };

    const startHermes = (channelId: string, publicWebClientId: string) => {
      if (cancelled) return;
      clearTimers();
      closeSocket();

      try {
        const wsUrl = `wss://hermes.twitch.tv/v1?clientId=${encodeURIComponent(publicWebClientId)}`;
        const ws = new WebSocket(wsUrl);
        activeSocket = ws;

        ws.onopen = () => {
          if (cancelled || activeSocket !== ws) return;
          try {
            const frame = buildHermesRaidSubscribeFrame(channelId, makeClientId(), makeClientId());
            ws.send(JSON.stringify(frame));
            hermesPingTimer = window.setInterval(() => {
              if (!cancelled && ws.readyState === WebSocket.OPEN) {
                try {
                  ws.send(JSON.stringify({ type: 'ping', id: makeClientId() }));
                } catch {
                  // handled by onclose
                }
              }
            }, 55_000);
          } catch (error: unknown) {
            logOperationError('raid.hermesSubscribe', error, { channelLogin: cleanLogin });
          }
        };

        ws.onmessage = (event) => {
          if (cancelled || activeSocket !== ws || typeof event.data !== 'string') return;
          try {
            const payload = JSON.parse(event.data) as unknown;
            const target = parseHermesRaidMessage(payload, cleanLogin);
            if (target) {
              emitRaid(target);
            }
          } catch {
            // ignore non-JSON frames
          }
        };

        ws.onerror = () => {
          // non-fatal background raid watcher
        };

        ws.onclose = () => {
          if (cancelled || activeSocket !== ws) return;
          clearTimers();
          activeSocket = null;
          reconnectTimer = window.setTimeout(() => {
            if (!cancelled) startHermes(channelId, publicWebClientId);
          }, 8000);
        };
      } catch (error: unknown) {
        logOperationError('raid.hermesConnect', error, { channelLogin: cleanLogin });
      }
    };

    const startEventSub = (
      wsEndpoint: string,
      fallbackChannelId: string | null,
      publicWebClientId: string
    ) => {
      if (cancelled) return;
      clearTimers();
      closeSocket();

      let subscribed = false;
      let fallbackTriggered = false;

      const triggerHermesFallback = () => {
        if (cancelled || fallbackTriggered || !fallbackChannelId) return;
        fallbackTriggered = true;
        startHermes(fallbackChannelId, publicWebClientId);
      };

      try {
        const ws = new WebSocket(wsEndpoint);
        activeSocket = ws;

        ws.onmessage = async (event) => {
          if (cancelled || typeof event.data !== 'string') return;
          try {
            const payload = JSON.parse(event.data) as {
              metadata?: { message_type?: string };
              payload?: { session?: { id?: string; reconnect_url?: string } };
            };
            const msgType = payload.metadata?.message_type;

            if (msgType === 'session_welcome') {
              const sessionId = payload.payload?.session?.id;
              if (!sessionId || subscribed) return;
              subscribed = true;
              const headers: Record<string, string> = { 'Content-Type': 'application/json' };
              if (oauthSessionToken) {
                headers.Authorization = `Bearer ${oauthSessionToken}`;
              }
              const subRes = await fetch('/api/twitch/eventsub/raid', {
                method: 'POST',
                headers,
                signal: abortController.signal,
                body: JSON.stringify({
                  channelLogin: cleanLogin,
                  sessionId,
                }),
              });
              if (!subRes.ok) {
                triggerHermesFallback();
              }
              return;
            }

            if (msgType === 'session_reconnect') {
              const reconnectUrl = payload.payload?.session?.reconnect_url;
              if (reconnectUrl && reconnectUrl.startsWith('wss://')) {
                startEventSub(reconnectUrl, fallbackChannelId, publicWebClientId);
              }
              return;
            }

            if (msgType === 'notification') {
              const target = parseEventSubRaidNotification(payload, cleanLogin);
              if (target) {
                emitRaid(target);
              }
            }
          } catch {
            // ignore malformed frames or aborted requests
          }
        };

        ws.onerror = () => {
          triggerHermesFallback();
        };

        ws.onclose = () => {
          if (cancelled || activeSocket !== ws) return;
          activeSocket = null;
          if (!subscribed) {
            triggerHermesFallback();
          }
        };
      } catch (error: unknown) {
        logOperationError('raid.eventSubConnect', error, { channelLogin: cleanLogin });
        triggerHermesFallback();
      }
    };

    void (async () => {
      try {
        const headers: Record<string, string> = {};
        if (oauthSessionToken) {
          headers.Authorization = `Bearer ${oauthSessionToken}`;
        }
        const res = await fetch(
          `/api/twitch/channel/${encodeURIComponent(cleanLogin)}/raid-config`,
          {
            cache: 'no-store',
            headers,
            signal: abortController.signal,
          }
        );
        if (!res.ok || cancelled) return;
        const cfg = (await res.json()) as RaidConfigResponse;
        if (cancelled) return;

        const publicWebClientId = cfg.publicWebClientId || 'kimne78kx3ncx6brgo4mv6wki5h1ko';
        const channelId = typeof cfg.channelId === 'string' && cfg.channelId ? cfg.channelId : null;

        if (cfg.eventSubReady) {
          startEventSub(
            'wss://eventsub.wss.twitch.tv/ws?keepalive_timeout_seconds=30',
            channelId,
            publicWebClientId
          );
        } else if (channelId) {
          startHermes(channelId, publicWebClientId);
        }
      } catch {
        // silent fallback if offline or aborted
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
      clearTimers();
      closeSocket();
    };
  }, [channelLogin, isVod, oauthSessionToken]);
}
