import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildBttvLookupMap, DEFAULT_BTTV_EMOTES } from '../data/bttvCatalog';
import type { BttvEmote, ChatMessage, ChatTopEvent, StreamChannel } from '../types/twitch';
import { parseIrcChatEvent, parseIrcMessage, tokenizeChatMessage } from '../utils/bttvParser';
import {
  clampChatDelaySeconds,
  partitionDueChatEntries,
  type PendingChatEntry,
} from '../utils/chatDelayQueue';
import {
  buildTwitchBadgeLookup,
  type TwitchBadgeDef,
  type TwitchBadgeLookup,
} from '../utils/twitchBadges';
import { logOperationError } from '../utils/errorLogger';
import { readJsonResponse } from '../utils/safeJson';

interface UseTwitchChatOptions {
  channel: StreamChannel;
  enableBttvGlobal: boolean;
  enableBttvChannel: boolean;
  chatDelaySeconds?: number;
  signedInUser?: string | null;
  oauthSessionToken?: string | null;
  canSendIrc?: boolean;
}

function formatNowTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const MAX_MESSAGES = 220;

export function useTwitchChat({
  channel,
  enableBttvGlobal,
  enableBttvChannel,
  chatDelaySeconds = 0,
  signedInUser,
  oauthSessionToken,
  canSendIrc = false,
}: UseTwitchChatOptions) {
  const [globalEmotes, setGlobalEmotes] = useState<BttvEmote[]>(DEFAULT_BTTV_EMOTES);
  const [channelEmotes, setChannelEmotes] = useState<BttvEmote[]>([]);
  const [globalBadges, setGlobalBadges] = useState<TwitchBadgeDef[]>([]);
  const [channelBadges, setChannelBadges] = useState<TwitchBadgeDef[]>([]);
  const [ircState, setIrcState] = useState<'connecting' | 'connected' | 'error'>('connecting');
  const [ircAuthMode, setIrcAuthMode] = useState<'authenticated' | 'anonymous'>('anonymous');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [ircTopEvent, setIrcTopEvent] = useState<ChatTopEvent | null>(null);
  const [apiEvents, setApiEvents] = useState<{
    poll: ChatTopEvent | null;
    hypeTrain: ChatTopEvent | null;
    pinnedMessage: ChatTopEvent | null;
  }>({ poll: null, hypeTrain: null, pinnedMessage: null });
  const [dismissedEventIds, setDismissedEventIds] = useState<string[]>([]);
  const [eventClockTick, setEventClockTick] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const activeChannelLoginRef = useRef(channel.login.toLowerCase());
  activeChannelLoginRef.current = channel.login.toLowerCase();

  const chatDelaySecondsRef = useRef(clampChatDelaySeconds(chatDelaySeconds));
  chatDelaySecondsRef.current = clampChatDelaySeconds(chatDelaySeconds);
  const pendingDelayQueueRef = useRef<PendingChatEntry<ChatMessage>[]>([]);
  const delayFlushTimerRef = useRef<number | null>(null);

  const clearPendingDelayQueue = useCallback(() => {
    pendingDelayQueueRef.current = [];
    if (delayFlushTimerRef.current !== null) {
      window.clearTimeout(delayFlushTimerRef.current);
      delayFlushTimerRef.current = null;
    }
  }, []);

  const flushDueDelayedMessages = useCallback(() => {
    if (delayFlushTimerRef.current !== null) {
      window.clearTimeout(delayFlushTimerRef.current);
      delayFlushTimerRef.current = null;
    }
    if (pendingDelayQueueRef.current.length === 0) return;

    const { due, remaining, nextWaitMs } = partitionDueChatEntries(
      pendingDelayQueueRef.current,
      Date.now(),
      chatDelaySecondsRef.current
    );
    pendingDelayQueueRef.current = remaining;

    if (due.length > 0) {
      setMessages((prev) => [...prev, ...due].slice(-MAX_MESSAGES));
    }

    if (nextWaitMs !== null) {
      delayFlushTimerRef.current = window.setTimeout(() => {
        delayFlushTimerRef.current = null;
        flushDueDelayedMessages();
      }, nextWaitMs);
    }
  }, []);

  const enqueueIncomingMessages = useCallback(
    (incoming: ChatMessage[]) => {
      if (incoming.length === 0) return;
      const delaySec = chatDelaySecondsRef.current;
      if (delaySec <= 0) {
        if (pendingDelayQueueRef.current.length > 0) {
          flushDueDelayedMessages();
        }
        setMessages((prev) => [...prev, ...incoming].slice(-MAX_MESSAGES));
        return;
      }

      const now = Date.now();
      for (const msg of incoming) {
        pendingDelayQueueRef.current.push({ item: msg, receivedAtMs: now });
      }
      // Keep buffered delay queue bounded under extremely busy chats
      if (pendingDelayQueueRef.current.length > MAX_MESSAGES * 4) {
        pendingDelayQueueRef.current = pendingDelayQueueRef.current.slice(-(MAX_MESSAGES * 4));
      }
      flushDueDelayedMessages();
    },
    [flushDueDelayedMessages]
  );

  // Immediately re-evaluate queued messages whenever the user changes the chat sync delay
  useEffect(() => {
    flushDueDelayedMessages();
  }, [chatDelaySeconds, flushDueDelayedMessages]);

  // Fetch global BetterTTV + 7TV + FFZ emotes once via our Express proxy
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/bttv/global');
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading global emotes`);
        }
        const data = await readJsonResponse<{ emotes?: BttvEmote[] }>(res);
        if (cancelled || !data || !Array.isArray(data.emotes)) return;
        setGlobalEmotes(data.emotes);
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('emotes.fetchGlobal', error);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch channel-specific BetterTTV + 7TV + FFZ emotes whenever channel changes
  useEffect(() => {
    let cancelled = false;
    setChannelEmotes([]);
    (async () => {
      try {
        const res = await fetch(`/api/bttv/channel/${encodeURIComponent(channel.login)}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading channel emotes`);
        }
        const data = await readJsonResponse<{ emotes?: BttvEmote[] }>(res);
        if (cancelled || !data || !Array.isArray(data.emotes)) return;
        setChannelEmotes(data.emotes);
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('emotes.fetchChannel', error, { channel: channel.login });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [channel.login]);

  // Fetch official Twitch global & channel-specific chat badges (subscriber tiers, bits, etc.)
  useEffect(() => {
    let cancelled = false;
    setChannelBadges([]);
    (async () => {
      try {
        const res = await fetch(`/api/twitch/badges/${encodeURIComponent(channel.login)}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading channel badges`);
        }
        const data = await readJsonResponse<{
          global?: TwitchBadgeDef[];
          channelBadges?: TwitchBadgeDef[];
        }>(res);
        if (cancelled || !data) return;
        if (Array.isArray(data.global) && data.global.length > 0) {
          setGlobalBadges(data.global);
        }
        if (Array.isArray(data.channelBadges)) {
          setChannelBadges(data.channelBadges);
        }
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('badges.fetchChannel', error, { channel: channel.login });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [channel.login]);

  const badgeLookup: TwitchBadgeLookup = useMemo(
    () => buildTwitchBadgeLookup(globalBadges, channelBadges),
    [globalBadges, channelBadges]
  );

  const allEmotes = useMemo(() => {
    const merged = new Map<string, BttvEmote>();
    for (const e of globalEmotes) merged.set(e.code, e);
    for (const e of channelEmotes) merged.set(e.code, e);
    return Array.from(merged.values());
  }, [globalEmotes, channelEmotes]);

  const bttvMap = useMemo(
    () =>
      buildBttvLookupMap(allEmotes, {
        enableGlobal: enableBttvGlobal,
        enableChannel: enableBttvChannel,
      }),
    [allEmotes, enableBttvGlobal, enableBttvChannel]
  );

  const bttvMapRef = useRef(bttvMap);
  bttvMapRef.current = bttvMap;
  const channelDisplayRef = useRef(channel.displayName);
  channelDisplayRef.current = channel.displayName;

  // Poll active channel poll / hype train / pinned message on channel change and every 30s
  useEffect(() => {
    let cancelled = false;
    setIrcTopEvent(null);
    setApiEvents({ poll: null, hypeTrain: null, pinnedMessage: null });
    setDismissedEventIds([]);

    const fetchEvents = async () => {
      try {
        const res = await fetch(`/api/twitch/channel/${encodeURIComponent(channel.login)}/events`, {
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = await readJsonResponse<{
          poll?: ChatTopEvent | null;
          hypeTrain?: ChatTopEvent | null;
          pinnedMessage?: ChatTopEvent | null;
        }>(res);
        if (cancelled || !data) return;
        setApiEvents({
          poll: data.poll ?? null,
          hypeTrain: data.hypeTrain ?? null,
          pinnedMessage: data.pinnedMessage ?? null,
        });
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('chat.fetchChannelEvents', error, { channel: channel.login });
        }
      }
    };

    void fetchEvents();
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchEvents();
    }, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
    };
  }, [channel.login]);

  // Allow live UI / controller events to push a chat top banner cleanly
  useEffect(() => {
    const onCustomChatEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<ChatTopEvent | null>).detail;
      if (!detail || typeof detail !== 'object') {
        setIrcTopEvent(null);
        return;
      }
      setIrcTopEvent(detail);
    };
    window.addEventListener('couchcast:chat-event', onCustomChatEvent);
    return () => window.removeEventListener('couchcast:chat-event', onCustomChatEvent);
  }, []);

  // Re-tokenize existing messages immediately when channel emotes finish loading or toggles change
  useEffect(() => {
    setMessages((prev) =>
      prev.map((msg) => ({
        ...msg,
        tokens: tokenizeChatMessage(
          msg.rawText,
          bttvMap,
          msg.twitchEmotesTag,
          channelDisplayRef.current
        ),
      }))
    );
  }, [bttvMap]);

  // Connect to Twitch IRC over WebSocket with automatic reconnect & keepalive PING
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let reconnectAttempt = 0;
    wsRef.current = null;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const noticeText = canSendIrc
      ? `Joined #${channel.login} live chat (Authenticated Twitch send + BTTV, 7TV & FFZ emotes active)`
      : `Joined #${channel.login} live chat (Read-only live IRC · Twitch, BTTV, 7TV & FFZ emotes active)`;

    const connectNotice: ChatMessage = {
      id: `sys-${channel.login}-${Date.now()}`,
      username: 'CouchCast',
      color: '#93C5FD',
      badges: [],
      rawText: noticeText,
      tokens: tokenizeChatMessage(
        noticeText,
        bttvMapRef.current,
        undefined,
        channel.displayName
      ),
      timestamp: formatNowTime(),
      source: 'system',
    };

    clearPendingDelayQueue();
    setMessages([connectNotice]);
    setIrcState('connecting');
    setIrcAuthMode('anonymous');

    let cachedLogin: string | null = null;
    let cachedToken: string | null = null;
    let credsFetched = !canSendIrc;

    const openSocket = async () => {
      if (closed) return;

      if (!credsFetched && canSendIrc) {
        credsFetched = true;
        try {
          const headers: Record<string, string> = {};
          if (oauthSessionToken) {
            headers.Authorization = `Bearer ${oauthSessionToken}`;
          }
          const credRes = await fetch('/api/auth/irc-credentials', {
            headers,
            cache: 'no-store',
          });
          if (credRes.ok) {
            const creds = (await credRes.json()) as { login?: string; oauthToken?: string };
            if (creds.login && creds.oauthToken) {
              cachedLogin = creds.login;
              cachedToken = creds.oauthToken;
            }
          }
        } catch (error: unknown) {
          logOperationError('irc.fetchCredentials', error, { channel: channel.login });
        }
      }

      if (closed) return;

      const scheduleReconnect = () => {
        if (closed || reconnectTimer !== null) return;
        const delayMs = Math.min(15000, 1500 * Math.pow(2, reconnectAttempt));
        reconnectAttempt = Math.min(4, reconnectAttempt + 1);
        setIrcState(reconnectAttempt >= 3 ? 'error' : 'connecting');
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          void openSocket();
        }, delayMs);
      };

      try {
        const socket = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
        ws = socket;
        wsRef.current = socket;
        const useAuth = Boolean(cachedLogin && cachedToken);
        const nick = useAuth
          ? cachedLogin!
          : `justinfan${Math.floor(10000 + Math.random() * 89999)}`;

        socket.onopen = () => {
          if (closed || ws !== socket) return;
          try {
            reconnectAttempt = 0;
            socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
            socket.send(useAuth ? `PASS oauth:${cachedToken}` : 'PASS SCHMOOPIIE');
            socket.send(`NICK ${nick}`);
            socket.send(`JOIN #${channel.login.toLowerCase()}`);
            setIrcAuthMode(useAuth ? 'authenticated' : 'anonymous');
            setIrcState('connected');

            if (pingTimer !== null) window.clearInterval(pingTimer);
            pingTimer = window.setInterval(() => {
              if (!closed && socket.readyState === WebSocket.OPEN) {
                try {
                  socket.send('PING :couchcast');
                } catch {
                  // handled by onclose/onerror
                }
              }
            }, 180_000);
          } catch (error: unknown) {
            logOperationError('irc.handshake', error, { channel: channel.login });
            setIrcState('error');
          }
        };

        socket.onmessage = (event) => {
          if (closed || ws !== socket || typeof event.data !== 'string') return;
          try {
            const lines = event.data.split('\r\n');
            const incoming: ChatMessage[] = [];

            for (const line of lines) {
              if (!line) continue;
              if (line.startsWith('PING')) {
                if (socket.readyState === WebSocket.OPEN) {
                  socket.send(line.replace('PING', 'PONG'));
                }
                continue;
              }
              if (line.includes(' RECONNECT ')) {
                socket.close();
                return;
              }
              const chatEvent = parseIrcChatEvent(line);
              if (chatEvent) {
                setIrcTopEvent(chatEvent);
              }
              const parsed = parseIrcMessage(line);
              if (!parsed) continue;
              incoming.push({
                id: parsed.id,
                username: parsed.username,
                color: parsed.color,
                badges: parsed.badges,
                badgeVersions: parsed.badgeVersions,
                rawText: parsed.text,
                twitchEmotesTag: parsed.twitchEmotesTag,
                tokens: tokenizeChatMessage(
                  parsed.text,
                  bttvMapRef.current,
                  parsed.twitchEmotesTag,
                  channelDisplayRef.current
                ),
                timestamp: formatNowTime(),
                source: 'irc',
              });
            }

            if (incoming.length > 0) {
              enqueueIncomingMessages(incoming);
            }
          } catch (error: unknown) {
            logOperationError('irc.parseMessage', error, { channel: channel.login });
          }
        };

        socket.onerror = (event) => {
          if (!closed && ws === socket) {
            logOperationError('irc.socketError', new Error('Twitch IRC WebSocket error'), {
              channel: channel.login,
              eventType: event.type,
            });
          }
        };

        socket.onclose = () => {
          if (closed || ws !== socket) return;
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          wsRef.current = null;
          scheduleReconnect();
        };
      } catch (error: unknown) {
        logOperationError('irc.connect', error, { channel: channel.login });
        scheduleReconnect();
      }
    };

    void openSocket();

    return () => {
      closed = true;
      clearTimers();
      clearPendingDelayQueue();
      wsRef.current = null;
      try {
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          ws.close();
        }
      } catch (error: unknown) {
        logOperationError('irc.close', error, { channel: channel.login });
      }
    };
  }, [
    channel.login,
    channel.displayName,
    canSendIrc,
    oauthSessionToken,
    clearPendingDelayQueue,
    enqueueIncomingMessages,
  ]);

  const sendLocalMessage = useCallback(
    (rawText: string) => {
      // Strip CR/LF to prevent IRC command injection
      const trimmed = rawText.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
      if (!trimmed) return false;
      try {
        let sentLive = false;
        const socket = wsRef.current;
        if (
          ircAuthMode === 'authenticated' &&
          socket &&
          socket.readyState === WebSocket.OPEN
        ) {
          socket.send(`PRIVMSG #${activeChannelLoginRef.current} :${trimmed}`);
          sentLive = true;
        }

        const msg: ChatMessage = {
          id: `${sentLive ? 'sent' : 'local'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          username: signedInUser || 'FedoraCouch',
          color: '#A78BFA',
          badges: sentLive ? [] : ['subscriber'],
          badgeVersions: sentLive ? [] : [{ setId: 'subscriber', version: '0' }],
          rawText: trimmed,
          tokens: tokenizeChatMessage(
            trimmed,
            bttvMapRef.current,
            undefined,
            channelDisplayRef.current
          ),
          timestamp: formatNowTime(),
          source: sentLive ? 'irc' : 'local',
        };
        setMessages((prev) => [...prev.slice(-(MAX_MESSAGES - 1)), msg]);
        return true;
      } catch (error: unknown) {
        logOperationError('chat.sendMessage', error);
        return false;
      }
    },
    [signedInUser, ircAuthMode]
  );

  const dismissTopEvent = useCallback((id: string) => {
    setDismissedEventIds((prev) => (prev.includes(id) ? prev : [...prev.slice(-30), id]));
    setIrcTopEvent((prev) => (prev && prev.id === id ? null : prev));
  }, []);

  const topEvent = useMemo<ChatTopEvent | null>(() => {
    void eventClockTick;
    const now = Date.now();
    const isAlive = (evt: ChatTopEvent | null): evt is ChatTopEvent => {
      if (!evt) return false;
      if (dismissedEventIds.includes(evt.id)) return false;
      if (typeof evt.expiresAt === 'number' && evt.expiresAt <= now) return false;
      return true;
    };

    const candidates: ChatTopEvent[] = [];
    if (isAlive(apiEvents.poll)) candidates.push(apiEvents.poll);
    if (isAlive(apiEvents.hypeTrain)) candidates.push(apiEvents.hypeTrain);
    if (isAlive(apiEvents.pinnedMessage)) candidates.push(apiEvents.pinnedMessage);
    if (isAlive(ircTopEvent)) candidates.push(ircTopEvent);
    if (candidates.length === 0) return null;

    const priorityOf = (kind: ChatTopEvent['kind']): number => {
      switch (kind) {
        case 'poll':
          return 5;
        case 'hype-train':
          return 4;
        case 'pinned':
        case 'announcement':
          return 3;
        case 'gift-sub':
        case 'raid':
          return 2;
        default:
          return 1;
      }
    };

    candidates.sort((a, b) => {
      const diff = priorityOf(b.kind) - priorityOf(a.kind);
      if (diff !== 0) return diff;
      return b.createdAt - a.createdAt;
    });
    return candidates[0];
  }, [apiEvents, ircTopEvent, dismissedEventIds, eventClockTick]);

  // Schedule exact cleanup when a timed top banner event expires so the banner slides smoothly closed
  useEffect(() => {
    if (!topEvent || typeof topEvent.expiresAt !== 'number') return undefined;
    const remainingMs = topEvent.expiresAt - Date.now();
    if (remainingMs <= 0) {
      setEventClockTick((t) => t + 1);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setEventClockTick((t) => t + 1);
    }, remainingMs + 40);
    return () => window.clearTimeout(timer);
  }, [topEvent]);

  return {
    messages,
    allEmotes,
    bttvMap,
    bttvCount: bttvMap.size,
    badgeLookup,
    ircState,
    ircAuthMode,
    topEvent,
    dismissTopEvent,
    sendLocalMessage,
  };
}
