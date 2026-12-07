import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BttvEmote } from '../types/twitch';
import { getEmoteProviderLabel } from '../utils/bttvParser';

interface TooltipCoords {
  x: number;
  y: number;
  placement: 'above' | 'below';
}

interface EmoteTooltipCardProps {
  coords: TooltipCoords;
  code: string;
  previewSrc: string;
  providerLabel: string;
  scopeLabel: string;
  channelLabel?: string;
  author?: string;
}

function EmoteTooltipCard({
  coords,
  code,
  previewSrc,
  providerLabel,
  scopeLabel,
  channelLabel,
  author,
}: EmoteTooltipCardProps) {
  const [imgErr, setImgErr] = useState(false);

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
        {!imgErr ? (
          <img
            src={previewSrc}
            alt={code}
            referrerPolicy="no-referrer"
            onError={() => setImgErr(true)}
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
}

export function EmoteToken({ emote, sizeClass = 'h-7' }: EmoteTokenProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const { triggerRef, coords, open, close } = useTooltipPosition();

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
      {imgFailed ? (
        <span
          className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 border border-white/15 font-mono text-[11px] font-semibold tracking-tight text-white"
          style={{ borderColor: `${emote.fallbackColor}66`, color: emote.fallbackColor }}
        >
          {emote.code}
        </span>
      ) : (
        <img
          src={emote.url}
          alt={emote.code}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className={`inline-block align-middle w-auto object-contain select-none ${sizeClass}`}
        />
      )}

      {coords && (
        <EmoteTooltipCard
          coords={coords}
          code={emote.code}
          previewSrc={emote.previewUrl || emote.url}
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
}

export function TwitchEmoteToken({
  id,
  code,
  url,
  previewUrl,
  channelName,
  sizeClass = 'h-7',
}: TwitchEmoteTokenProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const { triggerRef, coords, open, close } = useTooltipPosition();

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
      {imgFailed ? (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/10 font-mono text-[11px] font-semibold text-slate-200">
          {code}
        </span>
      ) : (
        <img
          src={url}
          alt={code}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className={`inline-block align-middle w-auto object-contain select-none ${sizeClass}`}
        />
      )}

      {coords && (
        <EmoteTooltipCard
          coords={coords}
          code={code}
          previewSrc={previewUrl || url}
          providerLabel="Twitch"
          scopeLabel={scopeLabel}
          channelLabel={resolvedChannel}
        />
      )}
    </span>
  );
}
