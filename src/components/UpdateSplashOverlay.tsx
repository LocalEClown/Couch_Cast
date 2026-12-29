import { useEffect, useState } from 'react';
import type { UpdateSplashState } from '../utils/updateSplash';

interface UpdateSplashOverlayProps {
  state: UpdateSplashState | null;
}

export function UpdateSplashOverlay({ state }: UpdateSplashOverlayProps) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    if (!state || state.phase !== 'complete') {
      setFadingOut(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setFadingOut(true);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [state]);

  if (!state) return null;

  const isComplete = state.phase === 'complete';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label="Updating CouchCast"
      data-testid="update-splash-overlay"
      data-phase={state.phase}
      className={`cc-splash-root fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0E14] text-[#F1F5F9] p-8 overflow-hidden select-none transition-opacity duration-300 ease-out ${
        fadingOut
          ? 'opacity-0 pointer-events-none'
          : isComplete
            ? 'opacity-100'
            : 'opacity-100 cc-splash-fade-in'
      }`}
    >
      <div className="cc-splash-card flex flex-col items-center justify-center text-center">
        <div
          aria-hidden="true"
          className="w-10 h-10 shrink-0 rounded-full border-[3px] border-white/12 border-t-[#7C5CFF] cc-splash-spin"
        />
        <h1 className="cc-splash-title mt-5 text-white">
          Updating CouchCast
        </h1>
        <p data-testid="update-splash-versions" className="cc-splash-subtitle mt-1.5 text-[#94A3B8]">
          Restarting to v{state.toVersion}…
        </p>
      </div>
    </div>
  );
}
