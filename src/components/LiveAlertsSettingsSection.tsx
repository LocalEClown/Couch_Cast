import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Gamepad2,
  Loader2,
  Moon,
  Play,
  Power,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type { LiveAlertsSettings, LiveWatcherHealthStatus } from '../types/twitch';
import {
  formatLiveAlertDurationLabel,
  LIVE_ALERT_DURATION_OPTIONS,
  toggleLiveAlertMutedLogin,
} from '../utils/liveAlertsConfig';
import { readJsonResponse } from '../utils/safeJson';

interface LiveAlertsSettingsSectionProps {
  pinnedLogins: string[];
  liveAlerts: LiveAlertsSettings;
  onUpdateLiveAlerts: (patch: Partial<LiveAlertsSettings>) => void;
  onWatchChannelLogin?: (login: string) => void;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Not yet';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Not yet';
  const diffSec = Math.max(0, Math.round((Date.now() - parsed) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  return `${diffHr}h ago`;
}

export function LiveAlertsSettingsSection({
  pinnedLogins,
  liveAlerts,
  onUpdateLiveAlerts,
  onWatchChannelLogin,
}: LiveAlertsSettingsSectionProps) {
  const [health, setHealth] = useState<LiveWatcherHealthStatus | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(true);
  const [isTogglingService, setIsTogglingService] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const refreshHealth = useCallback(async (silent = false) => {
    if (!silent) setIsLoadingHealth(true);
    try {
      const res = await fetch('/api/live-watcher/status', { cache: 'no-store' });
      const data = await readJsonResponse<LiveWatcherHealthStatus>(res);
      if (res.ok && data) {
        setHealth(data);
      }
    } catch {
      // keep previous health snapshot on transient fetch failures
    } finally {
      if (!silent) setIsLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    const timer = window.setInterval(() => {
      void refreshHealth(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshHealth]);

  const handleToggleService = async () => {
    if (!health) return;
    setIsTogglingService(true);
    setFeedback(null);
    try {
      const endpoint = health.serviceActive
        ? '/api/live-watcher/disable'
        : '/api/live-watcher/enable';
      const res = await fetch(endpoint, { method: 'POST' });
      const data = await readJsonResponse<{
        ok?: boolean;
        error?: string;
        status?: LiveWatcherHealthStatus;
      }>(res);
      if (data?.status) {
        setHealth(data.status);
      } else {
        await refreshHealth(true);
      }
      if (res.ok && data?.ok) {
        setFeedback({
          tone: 'ok',
          message: health.serviceActive
            ? 'Background live watcher stopped and disabled at login.'
            : 'Background live watcher is now running and will start automatically when you log in.',
        });
      } else {
        setFeedback({
          tone: 'error',
          message: data?.error || 'Could not update the background watcher service.',
        });
      }
    } catch {
      setFeedback({
        tone: 'error',
        message: 'Could not reach the local CouchCast service manager.',
      });
    } finally {
      setIsTogglingService(false);
    }
  };

  const handleSendTestAlert = async () => {
    setIsSendingTest(true);
    setFeedback(null);
    try {
      const targetLogin = pinnedLogins[0];
      const res = await fetch('/api/live-watcher/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetLogin ? { login: targetLogin } : {}),
      });
      const data = await readJsonResponse<{
        ok?: boolean;
        desktopNotificationSent?: boolean;
        status?: LiveWatcherHealthStatus;
        error?: string;
      }>(res);
      if (data?.status) {
        setHealth(data.status);
      } else {
        await refreshHealth(true);
      }
      if (res.ok && data?.ok) {
        setFeedback({
          tone: 'ok',
          message: data.desktopNotificationSent
            ? 'Test alert sent to KDE desktop notifications and your BuildSlateOS Alerts feed.'
            : 'Test alert added to your BuildSlateOS Alerts feed (desktop popups run inside the Linux AppImage).',
        });
      } else {
        setFeedback({
          tone: 'error',
          message: data?.error || 'Could not send test live alert.',
        });
      }
    } catch {
      setFeedback({
        tone: 'error',
        message: 'Failed to trigger test live notification.',
      });
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleClearRecentAlerts = async () => {
    try {
      const res = await fetch('/api/live-watcher/alerts', { method: 'DELETE' });
      const data = await readJsonResponse<{ status?: LiveWatcherHealthStatus }>(res);
      if (data?.status) {
        setHealth(data.status);
      } else {
        await refreshHealth(true);
      }
    } catch {
      // ignore clear errors
    }
  };

  const statusTone = health?.lastError
    ? 'error'
    : health?.serviceActive
      ? health.pausedReason
        ? 'paused'
        : 'running'
      : 'idle';

  return (
    <div
      data-testid="live-alerts-settings-section"
      className="space-y-4 pb-6 border-b border-white/10"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">
            Background Live Stream Alerts
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Get notified on your desktop and BuildSlateOS Alerts tab when pinned streamers go live—even when CouchCast is closed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="live-alerts-test-btn"
            disabled={isSendingTest}
            onClick={() => void handleSendTestAlert()}
            className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/12 border border-white/12 text-xs font-medium text-slate-100 whitespace-nowrap disabled:opacity-50"
          >
            {isSendingTest ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Send Test Notification
          </button>

          <button
            type="button"
            data-testid="live-alerts-refresh-health-btn"
            disabled={isLoadingHealth}
            onClick={() => void refreshHealth()}
            className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingHealth ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh Status
          </button>
        </div>
      </div>

      {/* Background Service Status & One-Click Install / Enable */}
      <div className="rounded-xl bg-[#111620] border border-white/10 px-5 py-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">
                Background Watcher Service
              </span>
              <span
                data-testid="live-watcher-status-pill"
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${
                  statusTone === 'running'
                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300'
                    : statusTone === 'paused'
                      ? 'bg-amber-500/15 border border-amber-400/35 text-amber-300'
                      : statusTone === 'error'
                        ? 'bg-rose-500/15 border border-rose-400/35 text-rose-300'
                        : 'bg-white/[0.06] border border-white/12 text-slate-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    statusTone === 'running'
                      ? 'bg-emerald-400'
                      : statusTone === 'paused'
                        ? 'bg-amber-400'
                        : statusTone === 'error'
                          ? 'bg-rose-400'
                          : 'bg-slate-400'
                  }`}
                />
                {isLoadingHealth && !health ? 'Checking…' : health?.serviceStateText || 'Not set up yet'}
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Runs as a tiny separate helper that checks Twitch once every 60 seconds, survives closing CouchCast, and starts automatically at login.
            </p>
          </div>

          <button
            type="button"
            data-testid="live-watcher-toggle-service-btn"
            disabled={isTogglingService || !health?.supported}
            onClick={() => void handleToggleService()}
            className={`tv-focusable inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
              health?.serviceActive
                ? 'bg-white/10 hover:bg-rose-500/25 border border-white/15 hover:border-rose-400/40 text-white'
                : 'bg-[#7C5CFF] hover:bg-[#6D4AEF] text-white shadow-lg'
            }`}
          >
            {isTogglingService ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Power className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {health?.serviceActive
              ? 'Stop Background Watcher'
              : health?.serviceInstalled
                ? 'Start Background Watcher'
                : 'Enable Background Alerts'}
          </button>
        </div>

        {/* Unsupported notice (e.g. web preview) */}
        {health && !health.supported && health.unsupportedReason && (
          <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/8 rounded-lg px-3.5 py-2">
            {health.unsupportedReason}
          </p>
        )}

        {/* Inline action feedback */}
        {feedback && (
          <div
            data-testid="live-alerts-feedback"
            className={`flex items-start gap-2 rounded-lg border px-3.5 py-2 text-xs ${
              feedback.tone === 'ok'
                ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-400/30 text-rose-200'
            }`}
          >
            {feedback.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Live Health & Error Diagnostics */}
        {health && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
            <div className="rounded-lg bg-white/[0.03] border border-white/8 px-3 py-2">
              <span className="block text-[11px] text-slate-400">Last Twitch Check</span>
              <span className="block font-mono text-slate-100 mt-0.5">
                {formatRelativeTime(health.lastCheckedAt)}
              </span>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/8 px-3 py-2">
              <span className="block text-[11px] text-slate-400">Watched Streamers</span>
              <span className="block font-mono text-slate-100 mt-0.5">
                {health.watchedLogins.length} active · {health.currentlyLiveLogins.length} live
              </span>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/8 px-3 py-2">
              <span className="block text-[11px] text-slate-400">Start at Login</span>
              <span className="block font-mono text-slate-100 mt-0.5">
                {health.serviceEnabled ? 'Enabled (auto-restart)' : 'Off'}
              </span>
            </div>
          </div>
        )}

        {/* Calm Paused or Error Notice */}
        {health?.pausedReason && !health.lastError && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-400/25 px-3.5 py-2 text-xs text-amber-200">
            <Moon className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
            <span>{health.pausedReason}</span>
          </div>
        )}

        {health?.lastError && (
          <div
            data-testid="live-watcher-last-error"
            className="flex items-start gap-2 rounded-lg bg-rose-500/10 border border-rose-400/30 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <span className="block font-semibold text-rose-100">Watcher issue detected</span>
              <span className="block leading-relaxed">{health.lastError}</span>
              {health.lastErrorAt && (
                <span className="block text-[11px] text-rose-300/80 font-mono">
                  Updated {formatRelativeTime(health.lastErrorAt)} — watcher keeps retrying automatically.
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live Alerts Controls Card */}
      <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
        {/* Master On/Off */}
        <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="block text-sm font-medium text-slate-100">
              Live Go-Live Alerts
            </span>
            <p className="text-xs text-slate-400">
              Turn pinned streamer go-live notifications on or off without uninstalling the watcher.
            </p>
          </div>
          <button
            type="button"
            data-testid="live-alerts-master-toggle"
            aria-pressed={liveAlerts.enabled}
            onClick={() => onUpdateLiveAlerts({ enabled: !liveAlerts.enabled })}
            className={`tv-focusable inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              liveAlerts.enabled
                ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            {liveAlerts.enabled ? (
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {liveAlerts.enabled ? 'Alerts On' : 'Alerts Off'}
          </button>
        </div>

        {/* Do Not Disturb */}
        <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="block text-sm font-medium text-slate-100">
              Do Not Disturb
            </span>
            <p className="text-xs text-slate-400">
              Quietly pause all desktop popups (new live streams still appear in your BuildSlateOS Alerts tab).
            </p>
          </div>
          <button
            type="button"
            data-testid="live-alerts-dnd-toggle"
            aria-pressed={liveAlerts.doNotDisturb}
            onClick={() => onUpdateLiveAlerts({ doNotDisturb: !liveAlerts.doNotDisturb })}
            className={`tv-focusable inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              liveAlerts.doNotDisturb
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Moon className="w-3.5 h-3.5" aria-hidden="true" />
            {liveAlerts.doNotDisturb ? 'Do Not Disturb: On' : 'Do Not Disturb: Off'}
          </button>
        </div>

        {/* Pause During Fullscreen Game */}
        <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="block text-sm font-medium text-slate-100">
              Pause While Playing a Fullscreen Game
            </span>
            <p className="text-xs text-slate-400">
              Automatically holds back popups when KDE Do Not Disturb or a Steam / Gamescope / Proton game is running.
            </p>
          </div>
          <button
            type="button"
            data-testid="live-alerts-game-pause-toggle"
            aria-pressed={liveAlerts.pauseDuringFullscreenGame}
            onClick={() =>
              onUpdateLiveAlerts({
                pauseDuringFullscreenGame: !liveAlerts.pauseDuringFullscreenGame,
              })
            }
            className={`tv-focusable inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              liveAlerts.pauseDuringFullscreenGame
                ? 'bg-[#7C5CFF]/25 border-[#7C5CFF]/60 text-white'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5" aria-hidden="true" />
            {liveAlerts.pauseDuringFullscreenGame ? 'Game Pause: On' : 'Game Pause: Off'}
          </button>
        </div>

        {/* Notification Duration */}
        <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="block text-sm font-medium text-slate-100">
              Notification Time On Screen
            </span>
            <p className="text-xs text-slate-400">
              How long each live alert stays visible before fading out.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0">
            {LIVE_ALERT_DURATION_OPTIONS.map((sec) => {
              const active = liveAlerts.notificationDurationSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  data-testid={`live-alert-duration-${sec}`}
                  aria-pressed={active}
                  onClick={() => onUpdateLiveAlerts({ notificationDurationSec: sec })}
                  className={`tv-focusable px-2.5 py-1.5 rounded-md font-mono text-xs font-medium whitespace-nowrap ${
                    active ? 'bg-[#7C5CFF] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {formatLiveAlertDurationLabel(sec)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Per-Pinned Streamer Alert Selection */}
        <div className="px-5 py-4 space-y-2.5">
          <div className="space-y-0.5">
            <span className="block text-sm font-medium text-slate-100">
              Pinned Streamers Sending Alerts
            </span>
            <p className="text-xs text-slate-400">
              All pinned streamers alert by default. Select any streamer below to mute or unmute their live alerts without unpinning them.
            </p>
          </div>

          {pinnedLogins.length === 0 ? (
            <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/8 rounded-lg px-3.5 py-2.5">
              You have no pinned streamers yet. Hold A on any stream card in Browse or Followed to pin them here.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {pinnedLogins.map((login) => {
                const isMuted = liveAlerts.mutedLogins.includes(login);
                return (
                  <button
                    key={login}
                    type="button"
                    data-testid={`live-alert-pin-toggle-${login}`}
                    aria-pressed={!isMuted}
                    onClick={() =>
                      onUpdateLiveAlerts({
                        mutedLogins: toggleLiveAlertMutedLogin(liveAlerts, login).mutedLogins,
                      })
                    }
                    className={`tv-focusable inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      !isMuted
                        ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/55 text-white'
                        : 'bg-white/[0.03] border-white/10 text-slate-400 line-through'
                    }`}
                  >
                    {!isMuted ? (
                      <Bell className="w-3.5 h-3.5 text-[#C4B5FD]" aria-hidden="true" />
                    ) : (
                      <BellOff className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    )}
                    <span>{login}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent BuildSlateOS Alerts Feed Preview */}
      {health && health.recentAlerts.length > 0 && (
        <div className="rounded-xl bg-[#111620] border border-white/8 px-5 py-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="block text-sm font-medium text-slate-100">
                Recent Alerts Feed (BuildSlateOS Guide Bar)
              </span>
              <span className="block text-xs text-slate-400">
                Saved for your BuildSlateOS Alerts tab. Select any alert to test opening that stream right now.
              </span>
            </div>
            <button
              type="button"
              data-testid="live-alerts-clear-feed-btn"
              onClick={() => void handleClearRecentAlerts()}
              className="tv-focusable inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs text-slate-300 hover:text-white shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Clear Feed
            </button>
          </div>

          <div className="space-y-1.5">
            {health.recentAlerts.slice(0, 5).map((alert) => (
              <div
                key={alert.id}
                className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] border border-white/8 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-white truncate">{alert.displayName}</span>
                    {alert.isTest && (
                      <span className="px-1.5 py-0.5 rounded bg-[#7C5CFF]/25 text-[#C4B5FD] text-[10px] font-mono">
                        TEST
                      </span>
                    )}
                    {alert.suppressed && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-mono">
                        QUIET
                      </span>
                    )}
                    <span className="text-slate-400 font-mono text-[11px]">
                      {formatRelativeTime(alert.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 truncate mt-0.5">
                    {alert.gameName ? `${alert.gameName} · ` : ''}
                    {alert.title}
                  </p>
                </div>

                {onWatchChannelLogin && (
                  <button
                    type="button"
                    onClick={() => onWatchChannelLogin(alert.login)}
                    className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-xs font-medium text-white shrink-0"
                  >
                    <Play className="w-3 h-3" aria-hidden="true" />
                    Watch
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
