import { useMemo, useState } from 'react';
import type {
  GamepadBindableAction,
  GamepadBindingsConfig,
  ResolvedGamepadMappingProfile,
} from '../utils/gamepadBindings';
import type { GamepadLiveInputSnapshot } from '../utils/gamepadInput';
import {
  buildControllerDiagramCallouts,
  formatLivePressedSummary,
  type ControllerCalloutDescriptor,
  type ControllerCalloutId,
} from '../utils/gamepadControllerDiagram';

interface ControllerLayoutDiagramProps {
  bindings: GamepadBindingsConfig;
  profile: ResolvedGamepadMappingProfile | null;
  connectedGamepad: string | null;
  liveInput: GamepadLiveInputSnapshot | null;
  capturingAction: GamepadBindableAction | null;
  hoveredAction: GamepadBindableAction | null;
  onSelectCallout?: (callout: ControllerCalloutDescriptor) => void;
}

const CALLOUT_BOX_COORDS: Record<
  ControllerCalloutId,
  { x: number; y: number; width: number; height: number }
> = {
  lt: { x: 8, y: 84, width: 216, height: 52 },
  lb: { x: 8, y: 162, width: 216, height: 52 },
  leftStick: { x: 8, y: 250, width: 216, height: 52 },
  dpad: { x: 8, y: 346, width: 216, height: 52 },

  view: { x: 234, y: 8, width: 160, height: 48 },
  guide: { x: 400, y: 8, width: 160, height: 48 },
  menu: { x: 566, y: 8, width: 160, height: 48 },

  rt: { x: 736, y: 74, width: 216, height: 52 },
  rb: { x: 736, y: 136, width: 216, height: 52 },
  y: { x: 736, y: 198, width: 216, height: 52 },
  b: { x: 736, y: 260, width: 216, height: 52 },
  x: { x: 736, y: 322, width: 216, height: 52 },
  a: { x: 736, y: 384, width: 216, height: 52 },
  rightStick: { x: 736, y: 446, width: 216, height: 52 },
};

function buildPolylinePoints(c: ControllerCalloutDescriptor): string {
  const pts: Array<[number, number]> = [[c.calloutX, c.calloutY]];
  if (c.elbowPoints) {
    for (const pt of c.elbowPoints) {
      pts.push(pt);
    }
  }
  pts.push([c.anchorX, c.anchorY]);
  return pts.map(([px, py]) => `${px},${py}`).join(' ');
}

export function ControllerLayoutDiagram({
  bindings,
  profile,
  connectedGamepad,
  liveInput,
  capturingAction,
  hoveredAction,
  onSelectCallout,
}: ControllerLayoutDiagramProps) {
  const [hoveredCalloutId, setHoveredCalloutId] = useState<ControllerCalloutId | null>(null);

  const callouts = useMemo(
    () =>
      buildControllerDiagramCallouts({
        bindings,
        profile,
        liveInput,
        highlightedAction: hoveredAction,
        capturingAction,
      }),
    [bindings, profile, liveInput, hoveredAction, capturingAction]
  );

  const byId = useMemo(() => {
    const map = new Map<ControllerCalloutId, ControllerCalloutDescriptor>();
    for (const c of callouts) {
      map.set(c.id, c);
    }
    return map;
  }, [callouts]);

  const livePressedSummary = useMemo(() => formatLivePressedSummary(callouts), [callouts]);

  const isActive = (id: ControllerCalloutId) => {
    const item = byId.get(id);
    return Boolean(item?.isPressed || item?.isHighlighted || hoveredCalloutId === id);
  };

  const isPressed = (id: ControllerCalloutId) => Boolean(byId.get(id)?.isPressed);

  const dpadUp = Boolean(
    liveInput?.dpad.up || liveInput?.pressedButtonIndices.includes(12)
  );
  const dpadDown = Boolean(
    liveInput?.dpad.down || liveInput?.pressedButtonIndices.includes(13)
  );
  const dpadLeft = Boolean(
    liveInput?.dpad.left || liveInput?.pressedButtonIndices.includes(14)
  );
  const dpadRight = Boolean(
    liveInput?.dpad.right || liveInput?.pressedButtonIndices.includes(15)
  );

  const lxOffset = Math.round((liveInput?.leftStick.x ?? 0) * 11);
  const lyOffset = Math.round((liveInput?.leftStick.y ?? 0) * 11);
  const rxOffset = Math.round((liveInput?.rightStick.x ?? 0) * 11);
  const ryOffset = Math.round((liveInput?.rightStick.y ?? 0) * 11);

  const ltFill = liveInput?.triggers.lt ?? (isPressed('lt') ? 1 : 0);
  const rtFill = liveInput?.triggers.rt ?? (isPressed('rt') ? 1 : 0);

  const faceColors: Record<'y' | 'b' | 'x' | 'a', { idle: string; letter: string }> = {
    y: { idle: '#F59E0B', letter: 'Y' },
    b: { idle: '#F43F5E', letter: 'B' },
    x: { idle: '#38BDF8', letter: 'X' },
    a: { idle: '#10B981', letter: 'A' },
  };

  const faceLabels: Record<'y' | 'b' | 'x' | 'a', string> =
    profile === 'playstation-raw'
      ? { y: '△', b: '○', x: '□', a: '✕' }
      : profile === 'nintendo-raw'
        ? { y: 'X', b: 'A', x: 'Y', a: 'B' }
        : { y: 'Y', b: 'B', x: 'X', a: 'A' };

  return (
    <div
      data-testid="controller-layout-diagram"
      className="rounded-xl bg-[#0D121B] border border-white/8 overflow-hidden"
    >
      {/* Diagram Header Strip */}
      <div className="px-5 py-3 border-b border-white/8 flex flex-wrap items-center justify-between gap-3 bg-[#111620]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              connectedGamepad ? 'bg-emerald-400' : 'bg-slate-600'
            }`}
            aria-hidden="true"
          />
          <span className="text-xs font-semibold text-slate-200">
            Interactive Controller Map
          </span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-400 truncate">
            Click any callout to rebind, or press buttons on your controller to test live
          </span>
        </div>

        <div
          data-testid="controller-live-input-readout"
          aria-live="polite"
          className="text-xs font-mono tabular-nums shrink-0"
        >
          {livePressedSummary ? (
            <span className="text-[#C4B5FD] font-semibold">
              Active: {livePressedSummary}
            </span>
          ) : (
            <span className="text-slate-500">
              {connectedGamepad ? 'Idle · Waiting for input' : 'Connect controller for live test'}
            </span>
          )}
        </div>
      </div>

      {/* Steam-style Interactive Vector Controller & Leader-Line Diagram */}
      <div className="px-3 py-4 sm:px-5 sm:py-5 bg-[radial-gradient(circle_at_50%_48%,rgba(124,92,255,0.11),transparent_62%)]">
        <svg
          viewBox="0 0 960 520"
          role="img"
          aria-label="Steam-style controller layout showing button mappings and live button presses"
          className="w-full h-auto select-none overflow-visible"
        >
          <defs>
            <linearGradient id="cc-shell-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#232B3E" />
              <stop offset="55%" stopColor="#171D2B" />
              <stop offset="100%" stopColor="#111622" />
            </linearGradient>
            <linearGradient id="cc-grip-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1B2232" />
              <stop offset="100%" stopColor="#101520" />
            </linearGradient>
            <radialGradient id="cc-stick-cap" cx="45%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#353F56" />
              <stop offset="70%" stopColor="#1D2434" />
              <stop offset="100%" stopColor="#131823" />
            </radialGradient>
            <filter id="cc-press-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* 1. Steam-Style Callout Leader Lines (rendered under callout anchors) */}
          <g aria-hidden="true">
            {callouts.map((c) => {
              const lit = c.isPressed || c.isHighlighted || hoveredCalloutId === c.id;
              return (
                <g key={`line-${c.id}`}>
                  <polyline
                    points={buildPolylinePoints(c)}
                    fill="none"
                    stroke={
                      c.isPressed
                        ? '#A78BFA'
                        : lit
                          ? '#7C5CFF'
                          : 'rgba(148, 163, 184, 0.34)'
                    }
                    strokeWidth={c.isPressed ? 2.6 : lit ? 2 : 1.35}
                    strokeDasharray={c.boundAction || c.buttonIndex === null ? undefined : '4 3'}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={c.anchorX}
                    cy={c.anchorY}
                    r={c.isPressed ? 4.5 : lit ? 3.5 : 2.5}
                    fill={c.isPressed ? '#DDD6FE' : lit ? '#7C5CFF' : '#64748B'}
                  />
                </g>
              );
            })}
          </g>

          {/* 2. Controller Triggers (LT / RT) */}
          <g data-testid="diagram-btn-lt">
            <path
              d="M 314 128 C 316 102, 330 88, 368 88 L 380 128 Z"
              fill={isPressed('lt') || ltFill > 0.2 ? '#7C5CFF' : '#1E2638'}
              stroke={isActive('lt') ? '#A78BFA' : 'rgba(255,255,255,0.18)'}
              strokeWidth={isActive('lt') ? 2.2 : 1.4}
              filter={isPressed('lt') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="346"
              y="112"
              textAnchor="middle"
              fill={isPressed('lt') ? '#FFFFFF' : '#94A3B8'}
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              LT
            </text>
          </g>

          <g data-testid="diagram-btn-rt">
            <path
              d="M 646 128 C 644 102, 630 88, 592 88 L 580 128 Z"
              fill={isPressed('rt') || rtFill > 0.2 ? '#7C5CFF' : '#1E2638'}
              stroke={isActive('rt') ? '#A78BFA' : 'rgba(255,255,255,0.18)'}
              strokeWidth={isActive('rt') ? 2.2 : 1.4}
              filter={isPressed('rt') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="614"
              y="112"
              textAnchor="middle"
              fill={isPressed('rt') ? '#FFFFFF' : '#94A3B8'}
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              RT
            </text>
          </g>

          {/* 3. Shoulder Bumpers (LB / RB) */}
          <g data-testid="diagram-btn-lb">
            <path
              d="M 294 166 C 296 138, 326 126, 392 128 L 398 156 L 296 172 Z"
              fill={isPressed('lb') ? '#7C5CFF' : isActive('lb') ? '#312A5A' : '#252E42'}
              stroke={isActive('lb') ? '#A78BFA' : 'rgba(255,255,255,0.2)'}
              strokeWidth={isActive('lb') ? 2.2 : 1.4}
              filter={isPressed('lb') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="344"
              y="151"
              textAnchor="middle"
              fill={isPressed('lb') ? '#FFFFFF' : '#CBD5E1'}
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              LB
            </text>
          </g>

          <g data-testid="diagram-btn-rb">
            <path
              d="M 666 166 C 664 138, 634 126, 568 128 L 562 156 L 664 172 Z"
              fill={isPressed('rb') ? '#7C5CFF' : isActive('rb') ? '#312A5A' : '#252E42'}
              stroke={isActive('rb') ? '#A78BFA' : 'rgba(255,255,255,0.2)'}
              strokeWidth={isActive('rb') ? 2.2 : 1.4}
              filter={isPressed('rb') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="616"
              y="151"
              textAnchor="middle"
              fill={isPressed('rb') ? '#FFFFFF' : '#CBD5E1'}
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              RB
            </text>
          </g>

          {/* 4. Main Ergonomic Controller Chassis */}
          <path
            d="
              M 386 146
              C 424 140, 536 140, 574 146
              C 626 154, 666 176, 676 226
              L 696 344
              C 704 394, 676 432, 642 432
              C 614 432, 594 398, 578 364
              C 568 342, 548 336, 480 336
              C 412 336, 392 342, 382 364
              C 366 398, 346 432, 318 432
              C 284 432, 256 394, 264 344
              L 284 226
              C 294 176, 334 154, 386 146 Z
            "
            fill="url(#cc-shell-grad)"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="2"
          />

          {/* Grip seam contours */}
          <path
            d="M 304 260 C 296 312, 290 364, 304 416"
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1.5"
          />
          <path
            d="M 656 260 C 664 312, 670 364, 656 416"
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1.5"
          />
          <path
            d="M 382 334 Q 480 344 578 334"
            fill="none"
            stroke="rgba(255,255,255,0.07)"
            strokeWidth="1.2"
          />

          {/* 5. Center Guide, View & Menu Buttons */}
          <g data-testid="diagram-btn-guide">
            <circle
              cx="480"
              cy="186"
              r="18"
              fill={isPressed('guide') ? '#7C5CFF' : isActive('guide') ? '#312A5A' : '#121722'}
              stroke={isActive('guide') ? '#C4B5FD' : 'rgba(255,255,255,0.22)'}
              strokeWidth={isActive('guide') ? 2.4 : 1.5}
              filter={isPressed('guide') ? 'url(#cc-press-glow)' : undefined}
            />
            <path
              d="M 472 179 L 488 193 M 488 179 L 472 193"
              stroke={isPressed('guide') ? '#FFFFFF' : '#94A3B8'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>

          <g data-testid="diagram-btn-view">
            <circle
              cx="438"
              cy="222"
              r="10.5"
              fill={isPressed('view') ? '#7C5CFF' : isActive('view') ? '#312A5A' : '#121722'}
              stroke={isActive('view') ? '#C4B5FD' : 'rgba(255,255,255,0.22)'}
              strokeWidth={isActive('view') ? 2.2 : 1.4}
              filter={isPressed('view') ? 'url(#cc-press-glow)' : undefined}
            />
            <rect
              x="433"
              y="218"
              width="6"
              height="5"
              rx="1"
              fill="none"
              stroke={isPressed('view') ? '#FFFFFF' : '#94A3B8'}
              strokeWidth="1.1"
            />
            <rect
              x="437"
              y="221"
              width="6"
              height="5"
              rx="1"
              fill="#121722"
              stroke={isPressed('view') ? '#FFFFFF' : '#94A3B8'}
              strokeWidth="1.1"
            />
          </g>

          <g data-testid="diagram-btn-menu">
            <circle
              cx="522"
              cy="222"
              r="10.5"
              fill={isPressed('menu') ? '#7C5CFF' : isActive('menu') ? '#312A5A' : '#121722'}
              stroke={isActive('menu') ? '#C4B5FD' : 'rgba(255,255,255,0.22)'}
              strokeWidth={isActive('menu') ? 2.2 : 1.4}
              filter={isPressed('menu') ? 'url(#cc-press-glow)' : undefined}
            />
            <line x1="517" y1="218.5" x2="527" y2="218.5" stroke={isPressed('menu') ? '#FFFFFF' : '#94A3B8'} strokeWidth="1.4" strokeLinecap="round" />
            <line x1="517" y1="222" x2="527" y2="222" stroke={isPressed('menu') ? '#FFFFFF' : '#94A3B8'} strokeWidth="1.4" strokeLinecap="round" />
            <line x1="517" y1="225.5" x2="527" y2="225.5" stroke={isPressed('menu') ? '#FFFFFF' : '#94A3B8'} strokeWidth="1.4" strokeLinecap="round" />
          </g>

          {/* 6. Left Analog Stick (live XY travel + L3 press highlight) */}
          <g data-testid="diagram-btn-leftStick">
            <circle
              cx="356"
              cy="224"
              r="31"
              fill="#0E131D"
              stroke={isActive('leftStick') ? '#7C5CFF' : 'rgba(255,255,255,0.12)'}
              strokeWidth={isActive('leftStick') ? 2.2 : 1.4}
            />
            <g transform={`translate(${lxOffset}, ${lyOffset})`}>
              <circle
                cx="356"
                cy="224"
                r="21"
                fill="url(#cc-stick-cap)"
                stroke={
                  isPressed('leftStick')
                    ? '#C4B5FD'
                    : isActive('leftStick')
                      ? '#7C5CFF'
                      : 'rgba(255,255,255,0.22)'
                }
                strokeWidth={isPressed('leftStick') ? 2.8 : 1.6}
                filter={isPressed('leftStick') ? 'url(#cc-press-glow)' : undefined}
              />
              <circle
                cx="356"
                cy="224"
                r="13"
                fill="none"
                stroke={isPressed('leftStick') ? '#A78BFA' : 'rgba(255,255,255,0.09)'}
                strokeWidth="1.3"
              />
            </g>
          </g>

          {/* 7. 4-Way Sculpted D-Pad (with per-direction live glow) */}
          <g data-testid="diagram-btn-dpad">
            <circle
              cx="410"
              cy="306"
              r="32"
              fill="#0E131D"
              stroke={isActive('dpad') ? '#7C5CFF' : 'rgba(255,255,255,0.12)'}
              strokeWidth={isActive('dpad') ? 2.2 : 1.2}
            />
            {/* Cross Base */}
            <path
              d="M 400 280 L 420 280 L 420 296 L 436 296 L 436 316 L 420 316 L 420 332 L 400 332 L 400 316 L 384 316 L 384 296 L 400 296 Z"
              fill="#232B3D"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            {/* Up Arm */}
            <rect
              x="402"
              y="282"
              width="16"
              height="16"
              rx="3"
              fill={dpadUp ? '#7C5CFF' : 'transparent'}
              filter={dpadUp ? 'url(#cc-press-glow)' : undefined}
            />
            {/* Down Arm */}
            <rect
              x="402"
              y="314"
              width="16"
              height="16"
              rx="3"
              fill={dpadDown ? '#7C5CFF' : 'transparent'}
              filter={dpadDown ? 'url(#cc-press-glow)' : undefined}
            />
            {/* Left Arm */}
            <rect
              x="386"
              y="298"
              width="16"
              height="16"
              rx="3"
              fill={dpadLeft ? '#7C5CFF' : 'transparent'}
              filter={dpadLeft ? 'url(#cc-press-glow)' : undefined}
            />
            {/* Right Arm */}
            <rect
              x="418"
              y="298"
              width="16"
              height="16"
              rx="3"
              fill={dpadRight ? '#7C5CFF' : 'transparent'}
              filter={dpadRight ? 'url(#cc-press-glow)' : undefined}
            />
            <circle cx="410" cy="306" r="4.5" fill="#171D2B" />
          </g>

          {/* 8. Right Analog Stick (live XY travel + R3 press highlight) */}
          <g data-testid="diagram-btn-rightStick">
            <circle
              cx="550"
              cy="306"
              r="31"
              fill="#0E131D"
              stroke={isActive('rightStick') ? '#7C5CFF' : 'rgba(255,255,255,0.12)'}
              strokeWidth={isActive('rightStick') ? 2.2 : 1.4}
            />
            <g transform={`translate(${rxOffset}, ${ryOffset})`}>
              <circle
                cx="550"
                cy="306"
                r="21"
                fill="url(#cc-stick-cap)"
                stroke={
                  isPressed('rightStick')
                    ? '#C4B5FD'
                    : isActive('rightStick')
                      ? '#7C5CFF'
                      : 'rgba(255,255,255,0.22)'
                }
                strokeWidth={isPressed('rightStick') ? 2.8 : 1.6}
                filter={isPressed('rightStick') ? 'url(#cc-press-glow)' : undefined}
              />
              <circle
                cx="550"
                cy="306"
                r="13"
                fill="none"
                stroke={isPressed('rightStick') ? '#A78BFA' : 'rgba(255,255,255,0.09)'}
                strokeWidth="1.3"
              />
            </g>
          </g>

          {/* 9. ABXY Face Buttons */}
          {(
            [
              { id: 'y', cx: 604, cy: 194 },
              { id: 'b', cx: 632, cy: 224 },
              { id: 'x', cx: 576, cy: 224 },
              { id: 'a', cx: 604, cy: 254 },
            ] as const
          ).map((btn) => {
            const pressed = isPressed(btn.id);
            const active = isActive(btn.id);
            const accent = faceColors[btn.id].idle;
            return (
              <g key={btn.id} data-testid={`diagram-btn-${btn.id}`}>
                <circle
                  cx={btn.cx}
                  cy={btn.cy}
                  r="14.5"
                  fill={pressed ? '#7C5CFF' : active ? '#2A234E' : '#121722'}
                  stroke={pressed ? '#DDD6FE' : active ? '#A78BFA' : accent}
                  strokeOpacity={pressed || active ? 1 : 0.72}
                  strokeWidth={pressed || active ? 2.4 : 1.8}
                  filter={pressed ? 'url(#cc-press-glow)' : undefined}
                />
                <text
                  x={btn.cx}
                  y={btn.cy + 4.5}
                  textAnchor="middle"
                  fill={pressed ? '#FFFFFF' : accent}
                  fontSize="12.5"
                  fontWeight="700"
                  fontFamily="Outfit, sans-serif"
                >
                  {faceLabels[btn.id]}
                </text>
              </g>
            );
          })}

          {/* 10. Interactive Steam-Style Callout Cards (exact pixel lock with leader lines) */}
          {callouts.map((callout) => {
            const box = CALLOUT_BOX_COORDS[callout.id];
            const clickable = Boolean(callout.boundAction && onSelectCallout);
            const lit =
              callout.isPressed || callout.isHighlighted || hoveredCalloutId === callout.id;
            const isRight = callout.zone === 'right';
            const isTop = callout.zone === 'top';
            return (
              <foreignObject
                key={`fo-${callout.id}`}
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                className="overflow-visible"
              >
                <button
                  type="button"
                  data-testid={`controller-callout-${callout.id}`}
                  data-pressed={callout.isPressed ? 'true' : 'false'}
                  onMouseEnter={() => setHoveredCalloutId(callout.id)}
                  onMouseLeave={() =>
                    setHoveredCalloutId((curr) => (curr === callout.id ? null : curr))
                  }
                  onFocus={() => setHoveredCalloutId(callout.id)}
                  onBlur={() =>
                    setHoveredCalloutId((curr) => (curr === callout.id ? null : curr))
                  }
                  onClick={() => {
                    if (clickable) {
                      onSelectCallout?.(callout);
                    }
                  }}
                  aria-label={`${callout.hardwareLabel}: ${callout.actionLabel}${
                    callout.isPressed ? ' (currently pressed)' : ''
                  }`}
                  className={`tv-focusable w-full h-full px-2.5 py-1 rounded-lg border flex flex-col justify-center transition-colors ${
                    isTop ? 'items-center text-center' : isRight ? 'items-start text-left' : 'items-end text-right'
                  } ${
                    callout.isPressed
                      ? 'bg-[#7C5CFF] border-[#DDD6FE] text-white shadow-lg'
                      : callout.isCapturing
                        ? 'bg-[#7C5CFF]/28 border-[#7C5CFF] text-white'
                        : lit
                          ? 'bg-[#1D2235] border-[#7C5CFF]/80 text-white'
                          : 'bg-[#121723]/95 border-white/10 text-slate-200 hover:border-white/25 hover:bg-[#171E2E]'
                  } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <span
                    className={`w-full truncate font-mono text-[10px] font-semibold uppercase tracking-wider leading-tight ${
                      callout.isPressed
                        ? 'text-white/90'
                        : lit
                          ? 'text-[#C4B5FD]'
                          : 'text-slate-400'
                    }`}
                  >
                    {callout.hardwareLabel}
                  </span>
                  <span
                    className={`w-full truncate text-xs font-medium leading-tight mt-0.5 ${
                      callout.isPressed
                        ? 'text-white font-semibold'
                        : callout.boundAction || callout.buttonIndex === null
                          ? 'text-slate-100'
                          : 'text-slate-500'
                    }`}
                  >
                    {callout.isCapturing ? 'Press any button...' : callout.actionLabel}
                  </span>
                </button>
              </foreignObject>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
