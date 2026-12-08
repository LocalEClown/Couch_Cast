import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Tv,
  UserCheck,
} from 'lucide-react';
import type { AuthCapabilities, AuthSession, DevicePairingState } from '../types/twitch';
import { validateChannelLogin } from '../utils/bttvParser';
import { logOperationError } from '../utils/errorLogger';

interface LoginViewProps {
  authSession: AuthSession;
  capabilities: AuthCapabilities;
  capabilitiesLoading?: boolean;
  followedCount: number;
  onLocalSignIn: (username: string) => void;
  onOAuthSignInSuccess: (sessionToken: string | null, session?: AuthSession) => Promise<void>;
  onSignOut: () => Promise<void>;
  onGoBrowse: () => void;
}

const INITIAL_DEVICE_STATE: DevicePairingState = {
  status: 'idle',
  flowId: null,
  userCode: null,
  verificationUri: null,
  verificationUriComplete: null,
  qrDataUrl: null,
  expiresAt: null,
  intervalSec: 5,
  errorMessage: null,
};

function formatCountdown(expiresAt: number | null, nowMs: number): string {
  if (!expiresAt) return '00:00';
  const remainingSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LoginView({
  authSession,
  capabilities,
  capabilitiesLoading = false,
  followedCount,
  onLocalSignIn,
  onOAuthSignInSuccess,
  onSignOut,
  onGoBrowse,
}: LoginViewProps) {
  const [usernameInput, setUsernameInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const [deviceState, setDeviceState] = useState<DevicePairingState>(INITIAL_DEVICE_STATE);
  const [popupPending, setPopupPending] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const pollTimerRef = useRef<number | null>(null);
  const activeFlowIdRef = useRef<string | null>(null);
  const autoStartedRef = useRef(false);

  const stopDevicePolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    activeFlowIdRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      stopDevicePolling();
    };
  }, [stopDevicePolling]);

  // Live countdown ticker while a real Twitch device code is pending
  useEffect(() => {
    if (deviceState.status !== 'pending' || !deviceState.expiresAt) return;
    const ticker = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (deviceState.expiresAt && current >= deviceState.expiresAt) {
        stopDevicePolling();
        setDeviceState((prev) => ({
          ...prev,
          status: 'expired',
          errorMessage: 'Activation code expired. Request a new code to pair.',
        }));
      }
    }, 1000);
    return () => window.clearInterval(ticker);
  }, [deviceState.status, deviceState.expiresAt, stopDevicePolling]);

  // Listen for origin-validated postMessage from the Browser OAuth popup callback
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      try {
        const origin = event.origin || '';
        const isTrustedOrigin =
          origin === window.location.origin ||
          origin.endsWith('.run.app') ||
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:');
        if (!isTrustedOrigin || !event.data || typeof event.data !== 'object') return;

        const payload = event.data as {
          type?: string;
          sessionToken?: string;
          error?: string;
        };

        if (payload.type === 'COUCHCAST_TWITCH_AUTH_SUCCESS') {
          setPopupPending(false);
          setOauthError(null);
          stopDevicePolling();
          setDeviceState(INITIAL_DEVICE_STATE);
          void onOAuthSignInSuccess(
            typeof payload.sessionToken === 'string' ? payload.sessionToken : null
          );
        } else if (payload.type === 'COUCHCAST_TWITCH_AUTH_ERROR') {
          setPopupPending(false);
          setOauthError(payload.error || 'Twitch authorization did not complete.');
        }
      } catch (error: unknown) {
        logOperationError('auth.popupMessage', error);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onOAuthSignInSuccess, stopDevicePolling]);

  const handleLocalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const check = validateChannelLogin(usernameInput);
      if (!check.valid) {
        setLocalError(check.error || 'Enter a valid Twitch username.');
        return;
      }
      setLocalError(null);
      setUsernameInput('');
      onLocalSignIn(check.login);
    } catch (err: unknown) {
      logOperationError('auth.localSignInSubmit', err);
      setLocalError('Could not complete sign-in. Please try again.');
    }
  };

  const schedulePoll = useCallback(
    (flowId: string, delaySec: number) => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
      }
      pollTimerRef.current = window.setTimeout(async () => {
        if (activeFlowIdRef.current !== flowId) return;
        try {
          const res = await fetch('/api/auth/twitch/device/poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ flowId }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            status?: string;
            intervalSec?: number;
            sessionToken?: string;
            session?: AuthSession;
            error?: string;
          };

          if (activeFlowIdRef.current !== flowId) return;

          if (data.status === 'authorized') {
            stopDevicePolling();
            setDeviceState({
              ...INITIAL_DEVICE_STATE,
              status: 'authorized',
            });
            setOauthError(null);
            await onOAuthSignInSuccess(data.sessionToken ?? null, data.session);
            return;
          }

          if (data.status === 'pending' || data.status === 'slow_down') {
            const nextInterval = Math.max(5, Number(data.intervalSec) || delaySec);
            setDeviceState((prev) => ({ ...prev, intervalSec: nextInterval }));
            schedulePoll(flowId, nextInterval);
            return;
          }

          stopDevicePolling();
          setDeviceState((prev) => ({
            ...prev,
            status:
              data.status === 'denied'
                ? 'denied'
                : data.status === 'expired'
                  ? 'expired'
                  : 'error',
            errorMessage: data.error || 'Device activation stopped. Try generating a new code.',
          }));
        } catch (error: unknown) {
          logOperationError('auth.devicePoll', error);
          if (activeFlowIdRef.current === flowId) {
            schedulePoll(flowId, Math.min(20, delaySec + 3));
          }
        }
      }, delaySec * 1000);
    },
    [onOAuthSignInSuccess, stopDevicePolling]
  );

  const handleStartDeviceFlow = useCallback(async () => {
    setOauthError(null);
    stopDevicePolling();
    setDeviceState({ ...INITIAL_DEVICE_STATE, status: 'requesting' });

    try {
      const res = await fetch('/api/auth/twitch/device/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        flowId?: string;
        userCode?: string;
        verificationUri?: string;
        verificationUriComplete?: string;
        qrDataUrl?: string;
        expiresIn?: number;
        intervalSec?: number;
        error?: string;
      };

      if (!res.ok || !data.flowId || !data.userCode) {
        setDeviceState({
          ...INITIAL_DEVICE_STATE,
          status: 'error',
          errorMessage: data.error || 'Could not start Twitch TV device activation.',
        });
        return;
      }

      const intervalSec = Math.max(5, Number(data.intervalSec) || 5);
      const expiresAt = Date.now() + Math.max(120, Number(data.expiresIn) || 1800) * 1000;
      setNowMs(Date.now());
      activeFlowIdRef.current = data.flowId;
      setDeviceState({
        status: 'pending',
        flowId: data.flowId,
        userCode: data.userCode,
        verificationUri: data.verificationUri || 'https://www.twitch.tv/activate',
        verificationUriComplete: data.verificationUriComplete || 'https://www.twitch.tv/activate',
        qrDataUrl: data.qrDataUrl || null,
        expiresAt,
        intervalSec,
        errorMessage: null,
      });

      schedulePoll(data.flowId, intervalSec);
    } catch (error: unknown) {
      logOperationError('auth.startDeviceFlow', error);
      setDeviceState({
        ...INITIAL_DEVICE_STATE,
        status: 'error',
        errorMessage: 'Network error requesting a Twitch device activation code.',
      });
    }
  }, [schedulePoll, stopDevicePolling]);

  // Automatically load a real twitch.tv/activate code + QR on mount when TWITCH_CLIENT_ID is configured (S0undTV-style)
  useEffect(() => {
    if (
      capabilities.hasServerClientId &&
      authSession.mode !== 'oauth' &&
      !autoStartedRef.current &&
      deviceState.status === 'idle'
    ) {
      autoStartedRef.current = true;
      void handleStartDeviceFlow();
    }
  }, [
    capabilities.hasServerClientId,
    authSession.mode,
    deviceState.status,
    handleStartDeviceFlow,
  ]);

  const handleOpenBrowserOAuth = async () => {
    setOauthError(null);
    setPopupPending(true);
    try {
      const res = await fetch('/api/auth/twitch/popup/url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientOrigin: window.location.origin }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };

      if (!res.ok || !data.url) {
        setPopupPending(false);
        setOauthError(data.error || 'Unable to prepare Twitch OAuth popup.');
        return;
      }

      const popup = window.open(
        data.url,
        'couchcast_twitch_oauth',
        'width=560,height=720,noopener=no'
      );
      if (!popup) {
        setPopupPending(false);
        setOauthError(
          'Your browser blocked the sign-in popup. Allow popups or scan the QR code / visit twitch.tv/activate.'
        );
      }
    } catch (error: unknown) {
      logOperationError('auth.openBrowserOAuth', error);
      setPopupPending(false);
      setOauthError('Could not launch Twitch browser sign-in.');
    }
  };

  const isSignedIn = authSession.mode === 'oauth' || authSession.mode === 'local';

  return (
    <main className="px-6 lg:px-8 py-10 space-y-8">
      <div className="space-y-2 border-b border-white/10 pb-6">
        <h1 className="text-3xl lg:text-4xl font-semibold text-white tracking-tight">
          {isSignedIn ? 'Account' : 'Sign In'}
        </h1>
        <p className="text-sm lg:text-base text-slate-300 max-w-2xl">
          Sign in with Twitch via TV activation code (<span className="font-mono text-slate-200">twitch.tv/activate</span>), QR scan, or Twitch browser login—or use a 100% Local Only account.
        </p>
      </div>

      <div data-tv-columns="true" className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
        {/* Column 1: Zero-Config Living-Room Profile / Active Account Summary */}
        <section
          aria-label="Twitch profile sign in"
          data-tv-column="left"
          className="rounded-2xl bg-[#141923] border border-white/8 p-8 flex flex-col justify-between gap-6"
        >
          {isSignedIn ? (
            <div className="space-y-6">
              <div className="flex items-start gap-4">
                {authSession.avatarUrl ? (
                  <img
                    src={authSession.avatarUrl}
                    alt={`${authSession.displayName || authSession.login} avatar`}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover border border-white/15 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-[#7C5CFF]/20 border border-[#7C5CFF]/40 flex items-center justify-center shrink-0">
                    <UserCheck className="w-6 h-6 text-[#C4B5FD]" aria-hidden="true" />
                  </div>
                )}

                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-mono text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {authSession.mode === 'oauth'
                      ? 'Verified Twitch OAuth Session'
                      : 'Local Only Account'}
                  </div>
                  <h2 className="text-2xl font-semibold text-white truncate">
                    @{authSession.login}
                  </h2>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {authSession.mode === 'oauth'
                      ? `Synced with Twitch for ${followedCount} followed channels and authenticated live IRC chat sending.`
                      : `100% local on this device with live status tracking for your ${followedCount} followed channels.`}
                  </p>
                </div>
              </div>

              <div className="text-xs font-mono text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-white/8">
                <span>
                  Follow Sync:{' '}
                  <strong className="text-slate-200 font-medium">
                    {authSession.mode === 'oauth' ? 'Twitch Account (Saved Locally)' : '100% Local Only'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Chat Mode:{' '}
                  <strong className="text-slate-200 font-medium">
                    {authSession.canSendIrc ? 'Live Twitch Send' : 'Read Live IRC + Local Preview'}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-white/8">
                <button
                  type="button"
                  data-tv-autofocus="true"
                  onClick={onGoBrowse}
                  className="tv-focusable inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap"
                >
                  <Tv className="w-4 h-4" aria-hidden="true" />
                  Browse Streams
                </button>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="tv-focusable inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/8 hover:bg-white/12 border border-white/12 text-sm font-medium text-slate-200 whitespace-nowrap"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleLocalSubmit} noValidate className="space-y-6">
              <div className="space-y-2">
                <h2 className="text-xl font-semibold text-white">Local Only</h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Make a local account to follow, track, pin and see your favorites account status without having to actually log in anywhere. It is 100% local. All info saved when resetting or uninstalling the app is deleted.
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="twitch-login-username"
                  className="block text-sm font-medium text-slate-200"
                >
                  Local Profile Name
                </label>
                <input
                  id="twitch-login-username"
                  type="text"
                  data-tv-autofocus={!capabilities.hasServerClientId ? 'true' : undefined}
                  value={usernameInput}
                  onChange={(e) => {
                    setUsernameInput(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="e.g. fedoragamer"
                  aria-invalid={Boolean(localError)}
                  className="tv-focusable w-full px-4 py-3 rounded-xl bg-[#0B0E14] border border-white/12 text-base text-white placeholder:text-slate-500 focus:border-[#7C5CFF]"
                />
                {localError && (
                  <p role="alert" className="text-sm text-rose-400">
                    {localError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="tv-focusable w-full sm:w-auto px-6 py-3.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap"
              >
                Use Local Only
              </button>
            </form>
          )}

          <p className="text-xs text-slate-400 pt-4 border-t border-white/8">
            Local Only lets you save custom followed channels and pinned streamers. Your chat overlay layout, stream position, and playback settings are saved automatically.
          </p>
        </section>

        {/* Column 2: Official Twitch Sign-In (S0undTV-style TV Activation Code + QR & Official Browser Login) */}
        <section
          aria-label="Twitch TV device code and browser OAuth"
          data-testid="twitch-oauth-panel"
          data-tv-column="right"
          className="rounded-2xl bg-[#141923] border border-white/8 p-8 flex flex-col justify-between gap-6"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <KeyRound className="w-5 h-5 text-[#7C5CFF] shrink-0" aria-hidden="true" />
                <h2 className="text-xl font-semibold text-white">
                  Sign in with Twitch
                </h2>
              </div>
              <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                {capabilitiesLoading && !capabilities.hasServerClientId
                  ? 'Checking...'
                  : capabilities.hasServerClientId
                    ? 'OAuth Ready'
                    : 'Not Enabled in Build'}
              </span>
            </div>

            {capabilitiesLoading && !capabilities.hasServerClientId ? (
              <div className="rounded-xl bg-[#0B0E14] border border-white/10 p-5 flex items-center gap-4 text-sm text-slate-300">
                <RefreshCw className="w-5 h-5 text-[#7C5CFF] animate-spin shrink-0" aria-hidden="true" />
                <span>Checking Twitch QR pairing availability...</span>
              </div>
            ) : !capabilities.hasServerClientId ? (
              <div className="rounded-xl bg-[#0B0E14] border border-white/10 p-5 space-y-2.5">
                <p className="text-sm text-slate-300 leading-relaxed">
                  Direct Twitch account linking (<span className="font-mono text-slate-200">twitch.tv/activate</span> QR pairing) is not enabled in this offline build.
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Use <strong className="text-slate-200 font-medium">Local Only</strong> on the left to follow, pin, and watch live channels immediately with zero setup, or set <span className="font-mono text-slate-300">TWITCH_CLIENT_ID</span> in server Secrets or <span className="font-mono text-slate-300">~/.config/couchcast/.env</span> on Linux to enable QR pairing.
                </p>
              </div>
            ) : (
              <>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Scan the QR code on your phone or visit{' '}
                  <span className="font-mono text-slate-200">twitch.tv/activate</span> to pair your TV, or use the browser login popup to sync follows and chat live.
                </p>

                {deviceState.status === 'requesting' && (
                  <div
                    data-testid="device-code-loading"
                    className="rounded-xl bg-[#0B0E14] border border-white/10 p-5 flex items-center gap-4 text-sm text-slate-300"
                  >
                    <RefreshCw className="w-5 h-5 text-[#7C5CFF] animate-spin shrink-0" aria-hidden="true" />
                    <span>Generating Twitch QR code and activation code...</span>
                  </div>
                )}

                {/* Live Device Code + Scannable QR Code Panel */}
                {deviceState.status === 'pending' && deviceState.userCode && (
                  <div
                    data-testid="live-device-code-panel"
                    className="rounded-xl bg-[#0B0E14] border border-white/10 p-5 flex flex-col sm:flex-row items-center gap-5"
                  >
                    {deviceState.qrDataUrl && (
                      <div className="bg-white p-2 rounded-lg shrink-0">
                        <img
                          src={deviceState.qrDataUrl}
                          alt="Scan to activate CouchCast on Twitch"
                          className="w-36 h-36 block"
                        />
                      </div>
                    )}

                    <div className="space-y-2.5 flex-1 min-w-0 text-center sm:text-left">
                      <div className="text-xs font-mono text-slate-400">
                        Open twitch.tv/activate on your phone and enter:
                      </div>
                      <div
                        data-testid="device-activation-code"
                        className="font-mono text-3xl font-semibold tracking-[0.2em] text-white tabular-nums"
                      >
                        {deviceState.userCode}
                      </div>
                      <div className="text-xs font-mono text-slate-400 tabular-nums">
                        Waiting for Twitch approval · Expires in{' '}
                        {formatCountdown(deviceState.expiresAt, nowMs)}
                      </div>
                      {deviceState.verificationUriComplete && (
                        <a
                          href={deviceState.verificationUriComplete}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tv-focusable inline-flex items-center gap-1.5 text-xs font-medium text-[#C4B5FD] hover:text-white underline underline-offset-4 rounded px-1"
                        >
                          Open twitch.tv/activate
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* Explicit Error / Expired / Denied Feedback */}
                {(deviceState.errorMessage || oauthError) && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 leading-relaxed"
                  >
                    {deviceState.errorMessage || oauthError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    data-testid="start-device-code-btn"
                    data-tv-autofocus={!isSignedIn ? 'true' : undefined}
                    aria-busy={deviceState.status === 'requesting'}
                    onClick={() => {
                      if (deviceState.status === 'requesting') return;
                      void handleStartDeviceFlow();
                    }}
                    className={`tv-focusable inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap ${
                      deviceState.status === 'requesting' ? 'opacity-60 cursor-wait' : ''
                    }`}
                  >
                    {deviceState.status === 'pending' ? (
                      <>
                        <RefreshCw className="w-4 h-4" aria-hidden="true" />
                        New TV Code &amp; QR
                      </>
                    ) : (
                      <>
                        <QrCode className="w-4 h-4" aria-hidden="true" />
                        {deviceState.status === 'requesting'
                          ? 'Requesting Code...'
                          : 'Get TV Code & QR'}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="browser-oauth-btn"
                    aria-busy={popupPending}
                    onClick={() => {
                      if (popupPending) return;
                      void handleOpenBrowserOAuth();
                    }}
                    className={`tv-focusable inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/8 hover:bg-white/12 border border-white/12 text-sm font-medium text-slate-100 whitespace-nowrap ${
                      popupPending ? 'opacity-60 cursor-wait' : ''
                    }`}
                  >
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    {popupPending ? 'Waiting for Twitch...' : 'Browser Login Popup'}
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-4 pt-4 border-t border-white/8 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              Official Twitch OAuth · Viewers never enter API keys
            </span>
            {deviceState.status === 'pending' && (
              <button
                type="button"
                onClick={() => {
                  stopDevicePolling();
                  setDeviceState(INITIAL_DEVICE_STATE);
                }}
                className="tv-focusable text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
              >
                Cancel Pairing
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
