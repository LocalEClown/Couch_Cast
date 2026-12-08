import { CheckCircle2, Tv } from 'lucide-react';
import type { UpdateSplashState } from '../utils/updateSplash';

interface UpdateSplashOverlayProps {
  state: UpdateSplashState | null;
}

const STEPS = [
  { id: 'downloading', label: 'Download & Verify' },
  { id: 'applying', label: 'Apply Update' },
  { id: 'complete', label: 'Ready' },
] as const;

export function UpdateSplashOverlay({ state }: UpdateSplashOverlayProps) {
  if (!state) return null;

  const isComplete = state.phase === 'complete';
  const activeStepIndex =
    state.phase === 'downloading' ? 0 : state.phase === 'applying' ? 1 : 2;

  const headline =
    state.phase === 'downloading'
      ? 'Downloading CouchCast Update'
      : state.phase === 'applying'
        ? 'Updating CouchCast'
        : 'CouchCast Updated';

  const subtitle =
    state.phase === 'downloading'
      ? `Fetching and verifying v${state.toVersion} bundle...`
      : state.phase === 'applying'
        ? `Applying v${state.toVersion} inside this window — no restart needed.`
        : `Now running CouchCast v${state.toVersion}.`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label={headline}
      data-testid="update-splash-overlay"
      data-phase={state.phase}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0E14] text-[#F1F5F9] overflow-hidden select-none cc-splash-fade-in"
    >
      {/* Subtle radial spotlight behind emblem */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(124,92,255,0.20),rgba(11,14,20,0)_58%)]"
      />

      <div className="relative z-10 w-full max-w-lg px-8 py-10 flex flex-col items-center text-center">
        {/* Animated Orbital CouchCast Emblem */}
        <div className="relative w-28 h-28 flex items-center justify-center mb-8">
          {/* Outer rotating orbital arc */}
          <svg
            viewBox="0 0 120 120"
            aria-hidden="true"
            className={`absolute inset-0 w-full h-full ${
              isComplete ? 'text-emerald-400' : 'text-[#7C5CFF] cc-splash-spin'
            }`}
          >
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="3"
            />
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={isComplete ? '340 340' : '110 230'}
            />
          </svg>

          {/* Inner counter-rotating subtle accent ring */}
          {!isComplete && (
            <svg
              viewBox="0 0 120 120"
              aria-hidden="true"
              className="absolute inset-2 w-[calc(100%-16px)] h-[calc(100%-16px)] text-[#A78BFA]/55 cc-splash-spin-reverse"
            >
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="48 280"
              />
            </svg>
          )}

          {/* Core Emblem Icon */}
          <div
            className={`w-16 h-16 rounded-2xl border flex items-center justify-center transition-colors duration-300 ${
              isComplete
                ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-300 cc-splash-pop'
                : 'bg-[#141923] border-[#7C5CFF]/45 text-white cc-splash-pulse'
            }`}
          >
            {isComplete ? (
              <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
            ) : (
              <Tv className="w-8 h-8 text-[#A78BFA]" aria-hidden="true" />
            )}
          </div>
        </div>

        {/* Title & Version Transition */}
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          {headline}
        </h1>

        <p className="mt-2 text-sm text-slate-300 max-w-md">{subtitle}</p>

        <div
          data-testid="update-splash-versions"
          className="mt-5 inline-flex items-center gap-3 font-mono tabular-nums text-xs sm:text-sm text-slate-400"
        >
          <span>v{state.fromVersion}</span>
          <span className="text-[#A78BFA]" aria-hidden="true">
            →
          </span>
          <span className={isComplete ? 'text-emerald-300 font-semibold' : 'text-white font-semibold'}>
            v{state.toVersion}
          </span>
        </div>

        {/* Animated Progress Track */}
        <div className="mt-6 w-full max-w-sm h-1.5 rounded-full bg-white/10 overflow-hidden">
          {isComplete ? (
            <div className="h-full w-full rounded-full bg-emerald-400 transition-all duration-300" />
          ) : (
            <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#7C5CFF] via-[#A78BFA] to-[#7C5CFF] cc-splash-sweep" />
          )}
        </div>

        {/* 3-Stage Step Rail */}
        <ol
          aria-label="Update progress steps"
          className="mt-6 flex items-center justify-center gap-5 text-xs font-medium"
        >
          {STEPS.map((step, idx) => {
            const done = isComplete || idx < activeStepIndex;
            const current = !isComplete && idx === activeStepIndex;
            return (
              <li
                key={step.id}
                className={`flex items-center gap-1.5 ${
                  done
                    ? 'text-emerald-300'
                    : current
                      ? 'text-white'
                      : 'text-slate-500'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    done
                      ? 'bg-emerald-400'
                      : current
                        ? 'bg-[#7C5CFF]'
                        : 'bg-slate-700'
                  }`}
                />
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
