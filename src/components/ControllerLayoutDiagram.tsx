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
  compactPreview?: boolean;
  hideHeader?: boolean;
}

const CALLOUT_BOX_COORDS: Record<
  ControllerCalloutId,
  { x: number; y: number; width: number; height: number }
> = {
  lt: { x: 4, y: 74, width: 240, height: 60 },
  lb: { x: 4, y: 152, width: 240, height: 60 },
  leftStick: { x: 4, y: 240, width: 240, height: 60 },
  dpad: { x: 4, y: 336, width: 240, height: 60 },

  view: { x: 224, y: 4, width: 168, height: 56 },
  guide: { x: 396, y: 4, width: 168, height: 56 },
  menu: { x: 568, y: 4, width: 168, height: 56 },

  rt: { x: 716, y: 66, width: 240, height: 56 },
  rb: { x: 716, y: 128, width: 240, height: 56 },
  y: { x: 716, y: 190, width: 240, height: 56 },
  b: { x: 716, y: 252, width: 240, height: 56 },
  x: { x: 716, y: 314, width: 240, height: 56 },
  a: { x: 716, y: 376, width: 240, height: 56 },
  rightStick: { x: 716, y: 438, width: 240, height: 56 },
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
  compactPreview = false,
  hideHeader = false,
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
      data-testid={compactPreview ? 'controller-layout-diagram-preview' : 'controller-layout-diagram'}
      className={
        hideHeader
          ? 'overflow-hidden'
          : 'rounded-xl bg-[#0D121B] border border-white/10 overflow-hidden shadow-lg'
      }
    >
      {/* Diagram Header Strip */}
      {!hideHeader && (
        <div className="px-4 py-3 border-b border-white/8 flex flex-wrap items-center justify-between gap-2 bg-[#111620]">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                connectedGamepad ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold text-white">
              Interactive Controller Map
            </span>
            <span className="text-xs text-slate-400 hidden sm:inline">
              · Click any callout to rebind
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
              <span className="text-slate-400">
                {connectedGamepad ? 'Ready · Press buttons to test' : 'Connect controller for live test'}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Steam-style Interactive Vector Controller & Leader-Line Diagram */}
      <div
        className={`${
          compactPreview ? 'p-2.5 sm:p-3' : 'p-4 sm:p-6'
        } bg-[radial-gradient(circle_at_50%_48%,rgba(124,92,255,0.14),transparent_65%)]`}
      >
        <svg
          viewBox="0 0 960 508"
          role="img"
          aria-label="Interactive controller layout showing button mappings and live button presses"
          className="w-full h-auto select-none overflow-visible"
        >
          <defs>
            <linearGradient id="cc-shell-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#263046" />
              <stop offset="55%" stopColor="#192030" />
              <stop offset="100%" stopColor="#121724" />
            </linearGradient>
            <linearGradient id="cc-grip-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1B2232" />
              <stop offset="100%" stopColor="#101520" />
            </linearGradient>
            <radialGradient id="cc-stick-cap" cx="45%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#3B4660" />
              <stop offset="70%" stopColor="#1F2738" />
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

          {/* 1. Steam-Style Callout Leader Lines */}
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
                        ? '#C4B5FD'
                        : lit
                          ? '#7C5CFF'
                          : 'rgba(148, 163, 184, 0.42)'
                    }
                    strokeWidth={c.isPressed ? 2.8 : lit ? 2.2 : 1.5}
                    strokeDasharray={c.boundAction || c.buttonIndex === null ? undefined : '4 3'}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={c.anchorX}
                    cy={c.anchorY}
                    r={c.isPressed ? 5 : lit ? 4 : 3}
                    fill={c.isPressed ? '#DDD6FE' : lit ? '#7C5CFF' : '#94A3B8'}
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
              stroke={isActive('lt') ? '#A78BFA' : 'rgba(255,255,255,0.24)'}
              strokeWidth={isActive('lt') ? 2.4 : 1.6}
              filter={isPressed('lt') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="346"
              y="113"
              textAnchor="middle"
              fill={isPressed('lt') ? '#FFFFFF' : '#CBD5E1'}
              fontSize="12"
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
              stroke={isActive('rt') ? '#A78BFA' : 'rgba(255,255,255,0.24)'}
              strokeWidth={isActive('rt') ? 2.4 : 1.6}
              filter={isPressed('rt') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="614"
              y="113"
              textAnchor="middle"
              fill={isPressed('rt') ? '#FFFFFF' : '#CBD5E1'}
              fontSize="12"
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
              stroke={isActive('lb') ? '#A78BFA' : 'rgba(255,255,255,0.24)'}
              strokeWidth={isActive('lb') ? 2.4 : 1.6}
              filter={isPressed('lb') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="344"
              y="152"
              textAnchor="middle"
              fill={isPressed('lb') ? '#FFFFFF' : '#E2E8F0'}
              fontSize="12"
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
              stroke={isActive('rb') ? '#A78BFA' : 'rgba(255,255,255,0.24)'}
              strokeWidth={isActive('rb') ? 2.4 : 1.6}
              filter={isPressed('rb') ? 'url(#cc-press-glow)' : undefined}
            />
            <text
              x="616"
              y="152"
              textAnchor="middle"
              fill={isPressed('rb') ? '#FFFFFF' : '#E2E8F0'}
              fontSize="12"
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
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="2.2"
          />

          {/* Grip seam contours */}
          <path
            d="M 304 260 C 296 312, 290 364, 304 416"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1.5"
          />
          <path
            d="M 656 260 C 664 312, 670 364, 656 416"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1.5"
          />
          <path
            d="M 382 334 Q 480 344 578 334"
            fill="none"
            stroke="rgba(255,255,255,0.09)"
            strokeWidth="1.3"
          />

          {/* 5. Center Guide, View & Menu Buttons */}
          <g data-testid="diagram-btn-guide">
            <circle
              cx="480"
              cy="186"
              r="18"
              fill={isPressed('guide') ? '#7C5CFF' : isActive('guide') ? '#312A5A' : '#121722'}
              stroke={isActive('guide') ? '#C4B5FD' : 'rgba(255,255,255,0.26)'}
              strokeWidth={isActive('guide') ? 2.4 : 1.6}
              filter={isPressed('guide') ? 'url(#cc-press-glow)' : undefined}
            />
            <path
              d="M 472 179 L 488 193 M 488 179 L 472 193"
              stroke={isPressed('guide') ? '#FFFFFF' : '#CBD5E1'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>

          <g data-testid="diagram-btn-view">
            <circle
              cx="438"
              cy="222"
              r="11"
              fill={isPressed('view') ? '#7C5CFF' : isActive('view') ? '#312A5A' : '#121722'}
              stroke={isActive('view') ? '#C4B5FD' : 'rgba(255,255,255,0.26)'}
              strokeWidth={isActive('view') ? 2.2 : 1.5}
              filter={isPressed('view') ? 'url(#cc-press-glow)' : undefined}
            />
            <rect
              x="433"
              y="218"
              width="6"
              height="5"
              rx="1"
              fill="none"
              stroke={isPressed('view') ? '#FFFFFF' : '#CBD5E1'}
              strokeWidth="1.2"
            />
            <rect
              x="437"
              y="221"
              width="6"
              height="5"
              rx="1"
              fill="#121722"
              stroke={isPressed('view') ? '#FFFFFF' : '#CBD5E1'}
              strokeWidth="1.2"
            />
          </g>

          <g data-testid="diagram-btn-menu">
            <circle
              cx="522"
              cy="222"
              r="11"
              fill={isPressed('menu') ? '#7C5CFF' : isActive('menu') ? '#312A5A' : '#121722'}
              stroke={isActive('menu') ? '#C4B5FD' : 'rgba(255,255,255,0.26)'}
              strokeWidth={isActive('menu') ? 2.2 : 1.5}
              filter={isPressed('menu') ? 'url(#cc-press-glow)' : undefined}
            />
            <line x1="517" y1="218.5" x2="527" y2="218.5" stroke={isPressed('menu') ? '#FFFFFF' : '#CBD5E1'} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="517" y1="222" x2="527" y2="222" stroke={isPressed('menu') ? '#FFFFFF' : '#CBD5E1'} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="517" y1="225.5" x2="527" y2="225.5" stroke={isPressed('menu') ? '#FFFFFF' : '#CBD5E1'} strokeWidth="1.5" strokeLinecap="round" />
          </g>

          {/* 6. Left Analog Stick */}
          <g data-testid="diagram-btn-leftStick">
            <circle
              cx="356"
              cy="224"
              r="31"
              fill="#0E131D"
              stroke={isActive('leftStick') ? '#7C5CFF' : 'rgba(255,255,255,0.16)'}
              strokeWidth={isActive('leftStick') ? 2.2 : 1.5}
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
                      : 'rgba(255,255,255,0.26)'
                }
                strokeWidth={isPressed('leftStick') ? 2.8 : 1.8}
                filter={isPressed('leftStick') ? 'url(#cc-press-glow)' : undefined}
              />
              <circle
                cx="356"
                cy="224"
                r="13"
                fill="none"
                stroke={isPressed('leftStick') ? '#A78BFA' : 'rgba(255,255,255,0.12)'}
                strokeWidth="1.3"
              />
            </g>
          </g>

          {/* 7. 4-Way Sculpted D-Pad */}
          <g data-testid="diagram-btn-dpad">
            <circle
              cx="410"
              cy="306"
              r="32"
              fill="#0E131D"
              stroke={isActive('dpad') ? '#7C5CFF' : 'rgba(255,255,255,0.16)'}
              strokeWidth={isActive('dpad') ? 2.2 : 1.4}
            />
            <path
              d="M 400 280 L 420 280 L 420 296 L 436 296 L 436 316 L 420 316 L 420 332 L 400 332 L 400 316 L 384 316 L 384 296 L 400 296 Z"
              fill="#232B3D"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <rect
              x="402"
              y="282"
              width="16"
              height="16"
              rx="3"
              fill={dpadUp ? '#7C5CFF' : 'transparent'}
              filter={dpadUp ? 'url(#cc-press-glow)' : undefined}
            />
            <rect
              x="402"
              y="314"
              width="16"
              height="16"
              rx="3"
              fill={dpadDown ? '#7C5CFF' : 'transparent'}
              filter={dpadDown ? 'url(#cc-press-glow)' : undefined}
            />
            <rect
              x="386"
              y="298"
              width="16"
              height="16"
              rx="3"
              fill={dpadLeft ? '#7C5CFF' : 'transparent'}
              filter={dpadLeft ? 'url(#cc-press-glow)' : undefined}
            />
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

          {/* 8. Right Analog Stick */}
          <g data-testid="diagram-btn-rightStick">
            <circle
              cx="550"
              cy="306"
              r="31"
              fill="#0E131D"
              stroke={isActive('rightStick') ? '#7C5CFF' : 'rgba(255,255,255,0.16)'}
              strokeWidth={isActive('rightStick') ? 2.2 : 1.5}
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
                      : 'rgba(255,255,255,0.26)'
                }
                strokeWidth={isPressed('rightStick') ? 2.8 : 1.8}
                filter={isPressed('rightStick') ? 'url(#cc-press-glow)' : undefined}
              />
              <circle
                cx="550"
                cy="306"
                r="13"
                fill="none"
                stroke={isPressed('rightStick') ? '#A78BFA' : 'rgba(255,255,255,0.12)'}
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
                  r="15"
                  fill={pressed ? '#7C5CFF' : active ? '#2A234E' : '#121722'}
                  stroke={pressed ? '#DDD6FE' : active ? '#A78BFA' : accent}
                  strokeOpacity={pressed || active ? 1 : 0.85}
                  strokeWidth={pressed || active ? 2.6 : 2}
                  filter={pressed ? 'url(#cc-press-glow)' : undefined}
                />
                <text
                  x={btn.cx}
                  y={btn.cy + 4.5}
                  textAnchor="middle"
                  fill={pressed ? '#FFFFFF' : accent}
                  fontSize="13.5"
                  fontWeight="700"
                  fontFamily="Outfit, sans-serif"
                >
                  {faceLabels[btn.id]}
                </text>
              </g>
            );
          })}

          {/* 10. High-Legibility Interactive Callout Cards */}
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
                {compactPreview ? (
                  <div
                    data-pressed={callout.isPressed ? 'true' : 'false'}
                    className={`pointer-events-none w-full h-full px-3 py-1.5 rounded-lg border flex flex-col justify-center ${
                      isTop
                        ? 'items-center text-center'
                        : isRight
                          ? 'items-start text-left'
                          : 'items-end text-right'
                    } ${
                      callout.isPressed
                        ? 'bg-[#7C5CFF] border-[#DDD6FE] text-white shadow-lg'
                        : callout.isCapturing
                          ? 'bg-[#7C5CFF]/30 border-[#7C5CFF] text-white'
                          : lit
                            ? 'bg-[#1D2235] border-[#7C5CFF] text-white'
                            : 'bg-[#121723]/95 border-white/15 text-slate-100'
                    }`}
                  >
                    <span
                      className={`w-full truncate font-mono text-[13px] font-bold uppercase tracking-wider leading-tight ${
                        callout.isPressed
                          ? 'text-white'
                          : lit
                            ? 'text-[#C4B5FD]'
                            : 'text-[#A78BFA]'
                      }`}
                    >
                      {callout.hardwareLabel}
                    </span>
                    <span
                      className={`w-full truncate text-[15px] font-semibold leading-tight mt-0.5 ${
                        callout.isPressed
                          ? 'text-white'
                          : callout.boundAction || callout.buttonIndex === null
                            ? 'text-white'
                            : 'text-slate-400'
                      }`}
                    >
                      {callout.isCapturing ? 'Press any button...' : callout.actionLabel}
                    </span>
                  </div>
                ) : (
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
                    className={`tv-focusable w-full h-full px-3 py-1.5 rounded-lg border flex flex-col justify-center transition-colors ${
                      isTop
                        ? 'items-center text-center'
                        : isRight
                          ? 'items-start text-left'
                          : 'items-end text-right'
                    } ${
                      callout.isPressed
                        ? 'bg-[#7C5CFF] border-[#DDD6FE] text-white shadow-lg'
                        : callout.isCapturing
                          ? 'bg-[#7C5CFF]/30 border-[#7C5CFF] text-white'
                          : lit
                            ? 'bg-[#1D2235] border-[#7C5CFF] text-white'
                            : 'bg-[#121723]/95 border-white/15 text-slate-100 hover:border-white/30 hover:bg-[#171E2E]'
                    } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <span
                      className={`w-full truncate font-mono text-[13px] font-bold uppercase tracking-wider leading-tight ${
                        callout.isPressed
                          ? 'text-white'
                          : lit
                            ? 'text-[#C4B5FD]'
                            : 'text-[#A78BFA]'
                      }`}
                    >
                      {callout.hardwareLabel}
                    </span>
                    <span
                      className={`w-full truncate text-[15px] font-semibold leading-tight mt-0.5 ${
                        callout.isPressed
                          ? 'text-white'
                          : callout.boundAction || callout.buttonIndex === null
                            ? 'text-white'
                            : 'text-slate-400'
                      }`}
                    >
                      {callout.isCapturing ? 'Press any button...' : callout.actionLabel}
                    </span>
                  </button>
                )}
              </foreignObject>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
