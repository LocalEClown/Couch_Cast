import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BttvEmote } from '../types/twitch';
import { getEmoteProviderLabel } from '../utils/bttvParser';

interface TooltipCoords {
  x: number;
  y: number;
  placement: 'above' | 'below';
}

function buildEmoteCandidateUrls(emote: BttvEmote, highRes = false): string[] {
  const list: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && typeof u === 'string' && !list.includes(u)) {
      list.push(u);
    }
  };

  if (highRes) {
    pushUnique(emote.previewUrl);
  }
  pushUnique(emote.url);
  if (Array.isArray(emote.fallbackUrls)) {
    for (const u of emote.fallbackUrls) {
      pushUnique(u);
    }
  }

  // Provider-specific resilient CDN fallbacks (handles WebP/AVIF/GIF/PNG & scale differences)
  if (emote.provider === '7tv' && emote.url.startsWith('https://cdn.7tv.app/')) {
    const base = emote.url.replace(/\/[^/]+$/, '');
    if (highRes) {
      pushUnique(`${base}/4x.webp`);
      pushUnique(`${base}/3x.webp`);
    }
    pushUnique(`${base}/2x.webp`);
    pushUnique(`${base}/2x.avif`);
    pushUnique(`${base}/2x.gif`);
    pushUnique(`${base}/2x.png`);
    pushUnique(`${base}/1x.webp`);
    pushUnique(`${base}/1x.gif`);
    pushUnique(`${base}/1x.png`);
  } else if (emote.provider === 'bttv' && emote.url.startsWith('https://cdn.betterttv.net/')) {
    const base = emote.url.replace(/\/[123]x(?:\.[a-z]+)?$/i, '');
    if (highRes) {
      pushUnique(`${base}/3x.webp`);
      pushUnique(`${base}/3x`);
    }
    pushUnique(`${base}/2x.webp`);
    pushUnique(`${base}/2x`);
    pushUnique(`${base}/1x.webp`);
    pushUnique(`${base}/1x`);
  } else if (emote.provider === 'ffz' && emote.url.startsWith('https://cdn.frankerfacez.com/')) {
    if (highRes && emote.url.endsWith('/2')) {
      pushUnique(emote.url.replace(/\/2$/, '/4'));
    }
    if (emote.url.endsWith('/2')) {
      pushUnique(emote.url.replace(/\/2$/, '/1'));
    }
  }

  return list;
}

function buildTwitchEmoteCandidateUrls(url: string, previewUrl?: string, highRes = false): string[] {
  const list: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && !list.includes(u)) list.push(u);
  };
  if (highRes && previewUrl) {
    pushUnique(previewUrl);
    if (previewUrl.includes('/default/dark/3.0')) {
      pushUnique(previewUrl.replace('/default/dark/3.0', '/static/dark/3.0'));
    }
  }
  pushUnique(url);
  if (url.includes('/default/dark/2.0')) {
    pushUnique(url.replace('/default/dark/2.0', '/static/dark/2.0'));
    pushUnique(url.replace('/default/dark/2.0', '/default/dark/1.0'));
  }
  return list;
}

interface EmoteTooltipCardProps {
  coords: TooltipCoords;
  code: string;
  previewSrc: string;
  fallbackSrc?: string;
  providerLabel: string;
  scopeLabel: string;
  channelLabel?: string;
  author?: string;
}

function EmoteTooltipCard({
  coords,
  code,
  previewSrc,
  fallbackSrc,
  providerLabel,
  scopeLabel,
  channelLabel,
  author,
}: EmoteTooltipCardProps) {
  const [srcIdx, setSrcIdx] = useState(0);
  const sources = useMemo(() => {
    const arr = [previewSrc];
    if (fallbackSrc && fallbackSrc !== previewSrc) arr.push(fallbackSrc);
    return arr;
  }, [previewSrc, fallbackSrc]);

  useEffect(() => {
    setSrcIdx(0);
  }, [previewSrc, fallbackSrc]);

  const currentSrc = sources[srcIdx] ?? null;
  const clampedX = Math.max(120, Math.min(window.innerWidth - 120, coords.x));

  return createPortal(
    <div
      role="tooltip"
      data-testid="emote-tooltip"
      className="pointer-events-none fixed z-[100] w-56 rounded-xl bg-[#0D1119]/98 border border-white/15 px-3.5 py-3 shadow-2xl backdrop-blur-md text-center"
      style={{
        left: `${clampedX}px`,
        top: `${coords.y}px`,
        transform:
          coords.placement === 'above'
            ? 'translate(-50%, calc(-100% - 10px))'
            : 'translate(-50%, 10px)',
      }}
    >
      <div className="flex items-center justify-center mb-2 min-h-12">
        {currentSrc ? (
          <img
            src={currentSrc}
            alt={code}
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            onError={() => setSrcIdx((prev) => prev + 1)}
            className="max-h-16 max-w-28 w-auto h-auto object-contain"
          />
        ) : (
          <span className="font-mono text-sm font-semibold text-slate-200">{code}</span>
        )}
      </div>

      <div className="text-sm font-semibold text-white truncate">{code}</div>
      <div className="text-xs text-[#C4B5FD] font-medium mt-0.5">
        {providerLabel} · {scopeLabel}
      </div>
      {channelLabel && (
        <div className="text-xs text-slate-300 mt-1 truncate">
          Channel: <span className="font-medium text-white">{channelLabel}</span>
        </div>
      )}
      {author && (
        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
          By {author}
        </div>
      )}
    </div>,
    document.body
  );
}

function useTooltipPosition() {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);

  const open = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const placement = rect.top > 180 ? 'above' : 'below';
    setCoords({
      x: rect.left + rect.width / 2,
      y: placement === 'above' ? rect.top : rect.bottom,
      placement,
    });
  }, []);

  const close = useCallback(() => {
    setCoords(null);
  }, []);

  useEffect(() => {
    if (!coords) return;
    const handleScroll = () => setCoords(null);
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [coords]);

  return { triggerRef, coords, open, close };
}

interface EmoteTokenProps {
  emote: BttvEmote;
  sizeClass?: string;
  highRes?: boolean;
  reloadNonce?: number;
}

export function EmoteToken({
  emote,
  sizeClass = 'h-7',
  highRes = false,
  reloadNonce = 0,
}: EmoteTokenProps) {
  const candidateUrls = useMemo(() => buildEmoteCandidateUrls(emote, highRes), [emote, highRes]);
  const [attemptIdx, setAttemptIdx] = useState(0);
  const { triggerRef, coords, open, close } = useTooltipPosition();

  // Reset attempt counter whenever the emote URL or reloadNonce changes
  useEffect(() => {
    setAttemptIdx(0);
  }, [emote.url, emote.id, reloadNonce]);

  const activeUrl = candidateUrls[attemptIdx] ?? null;
  const providerLabel = getEmoteProviderLabel(emote.provider);
  const scopeLabel = emote.source === 'bttv-global' ? 'Global Emote' : 'Channel Emote';
  const channelLabel =
    emote.source === 'bttv-channel' && emote.channelName
      ? emote.channelName
      : emote.source === 'bttv-global'
        ? 'Global'
        : undefined;

  return (
    <span
      ref={triggerRef}
      tabIndex={0}
      onMouseEnter={open}
      onMouseLeave={close}
      onFocus={open}
      onBlur={close}
      data-emote-code={emote.code}
      data-emote-provider={emote.provider}
      className="inline-flex items-center align-middle mx-0.5 cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7C5CFF]"
    >
      {!activeUrl ? (
        <span
          className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 border border-white/15 font-mono text-[11px] font-semibold tracking-tight text-white"
          style={{ borderColor: `${emote.fallbackColor}66`, color: emote.fallbackColor }}
        >
          {emote.code}
        </span>
      ) : (
        <img
          src={activeUrl}
          alt={emote.code}
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          onError={() => setAttemptIdx((prev) => prev + 1)}
          className={`inline-block align-middle w-auto object-contain select-none ${sizeClass}`}
        />
      )}

      {coords && (
        <EmoteTooltipCard
          coords={coords}
          code={emote.code}
          previewSrc={emote.previewUrl || activeUrl || emote.url}
          fallbackSrc={activeUrl || emote.url}
          providerLabel={providerLabel}
          scopeLabel={scopeLabel}
          channelLabel={channelLabel}
          author={emote.author}
        />
      )}
    </span>
  );
}

interface TwitchEmoteTokenProps {
  id: string;
  code: string;
  url: string;
  previewUrl?: string;
  channelName?: string;
  sizeClass?: string;
  highRes?: boolean;
  reloadNonce?: number;
}

export function TwitchEmoteToken({
  id,
  code,
  url,
  previewUrl,
  channelName,
  sizeClass = 'h-7',
  highRes = false,
  reloadNonce = 0,
}: TwitchEmoteTokenProps) {
  const candidateUrls = useMemo(
    () => buildTwitchEmoteCandidateUrls(url, previewUrl, highRes),
    [url, previewUrl, highRes]
  );
  const [attemptIdx, setAttemptIdx] = useState(0);
  const { triggerRef, coords, open, close } = useTooltipPosition();

  useEffect(() => {
    setAttemptIdx(0);
  }, [url, id, reloadNonce]);

  const activeUrl = candidateUrls[attemptIdx] ?? null;

  // Numeric short IDs on Twitch are Global emotes; emotesv2_ or higher IDs are typically Channel/Sub emotes
  const isLikelyGlobal = /^\d+$/.test(id) && Number(id) < 1000000;
  const scopeLabel = isLikelyGlobal ? 'Global Emote' : 'Channel / Sub Emote';
  const resolvedChannel = isLikelyGlobal ? 'Twitch Global' : channelName || 'Twitch Channel';

  return (
    <span
      ref={triggerRef}
      tabIndex={0}
      onMouseEnter={open}
      onMouseLeave={close}
      onFocus={open}
      onBlur={close}
      data-emote-code={code}
      data-emote-provider="twitch"
      className="inline-flex items-center align-middle mx-0.5 cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7C5CFF]"
    >
      {!activeUrl ? (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 font-mono text-[11px] font-semibold text-slate-200">
          {code}
        </span>
      ) : (
        <img
          src={activeUrl}
          alt={code}
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          onError={() => setAttemptIdx((prev) => prev + 1)}
          className={`inline-block align-middle w-auto object-contain select-none ${sizeClass}`}
        />
      )}

      {coords && (
        <EmoteTooltipCard
          coords={coords}
          code={code}
          previewSrc={previewUrl || activeUrl || url}
          fallbackSrc={activeUrl || url}
          providerLabel="Twitch"
          scopeLabel={scopeLabel}
          channelLabel={resolvedChannel}
        />
      )}
    </span>
  );
}
