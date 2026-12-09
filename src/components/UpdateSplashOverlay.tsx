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
    }, 220);
    return () => window.clearTimeout(timer);
  }, [state]);

  if (!state) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label="Updating CouchCast"
      data-testid="update-splash-overlay"
      data-phase={state.phase}
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0E14] text-[#F1F5F9] overflow-hidden select-none transition-opacity duration-250 ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 cc-splash-fade-in'
      }`}
    >
      <div className="flex flex-col items-center text-center p-8">
        <div
          aria-hidden="true"
          className="w-10 h-10 rounded-full border-[3px] border-white/12 border-t-[#7C5CFF] cc-splash-spin"
        />
        <h1 className="mt-5 text-[22px] font-semibold tracking-tight text-white">
          Updating CouchCast
        </h1>
        <p data-testid="update-splash-versions" className="mt-1.5 text-sm text-slate-400">
          Restarting to v{state.toVersion}…
        </p>
      </div>
    </div>
  );
}
