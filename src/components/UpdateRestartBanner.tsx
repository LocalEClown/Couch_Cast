import { ArrowUpCircle, RefreshCw } from 'lucide-react';

interface UpdateRestartBannerProps {
  pendingVersion: string | null;
  isRestarting: boolean;
  onRestart: () => void;
  variant?: 'sticky-bar' | 'floating';
}

export function UpdateRestartBanner({
  pendingVersion,
  isRestarting,
  onRestart,
  variant = 'floating',
}: UpdateRestartBannerProps) {
  if (!pendingVersion) return null;

  const content = (
    <>
      <ArrowUpCircle className="w-5 h-5 text-[#7C5CFF] shrink-0" aria-hidden="true" />
      <div className="flex items-center gap-2 text-sm text-white min-w-0">
        <span className="font-semibold whitespace-nowrap font-mono tabular-nums">
          Update v{pendingVersion} ready
        </span>
        <span className="hidden sm:inline text-slate-400" aria-hidden="true">
          ·
        </span>
        <span className="hidden sm:inline text-slate-300 truncate">
          Apply update inside CouchCast
        </span>
      </div>

      <button
        type="button"
        data-testid="update-restart-banner-btn"
        data-tv-focus-key="update-restart-banner-btn"
        aria-busy={isRestarting}
        onClick={() => {
          if (isRestarting) return;
          onRestart();
        }}
        className={`tv-focusable inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap shrink-0 ${
          isRestarting ? 'opacity-60 cursor-wait' : ''
        }`}
      >
        <RefreshCw
          className={`w-3.5 h-3.5 ${isRestarting ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        {isRestarting ? 'Updating...' : 'Apply Update'}
      </button>
    </>
  );

  if (variant === 'sticky-bar') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="update-restart-banner"
        className="w-full bg-[#141923]/98 border-b border-[#7C5CFF]/55 backdrop-blur-md shadow-xl"
      >
        <div className="max-w-[1640px] mx-auto px-6 lg:px-8 py-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">{content}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="update-restart-banner"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 pointer-events-none max-w-[92vw]"
    >
      <div className="pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-xl bg-[#141923]/95 border border-[#7C5CFF]/60 backdrop-blur-md shadow-2xl">
        {content}
      </div>
    </div>
  );
}
