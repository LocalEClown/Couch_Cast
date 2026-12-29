import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Power, Search, Settings } from 'lucide-react';
import { CURATED_CHANNELS, createCustomChannel } from './data/channels';
import type {
  AppUpdateStatus,
  AppView,
  AuthCapabilities,
  AuthSession,
  ChannelVod,
  ChatOverlaySettings,
  LiveAlertsSettings,
  PinnedLiveAlert,
  SidebarSettings,
  StreamChannel,
  VideoPreviewSettings,
  VideoQuality,
} from './types/twitch';
import { useGamepadNav, type GamepadAction } from './hooks/useGamepadNav';
import { useSpatialNavigation } from './hooks/useSpatialNavigation';
import { cycleTabOrder } from './utils/spatialNav';
import type { OutgoingRaidTarget } from './utils/twitchRaid';
import {
  isChannelFollowed,
  isLoginInList,
  mergeFollowedLogins,
  normalizeLogin,
} from './utils/followState';
import { logOperationError } from './utils/errorLogger';
import { readJsonResponse } from './utils/safeJson';
import {
  formatEmoteReloadStatusMessage,
  type EmoteReloadApiResponse,
} from './utils/emoteReload';
import {
  computePinnedAlertDismissDelayMs,
  evaluatePinnedLiveTransitions,
} from './utils/pinnedLiveNotifier';
import {
  clampSidebarWidth,
  clearAllCouchCastStorage,
  getDefaultLocalSnapshot,
  LOCAL_STORAGE_KEYS,
  loadLocalAccountSnapshot,
  partitionSidebarChannels,
  saveLocalAccountSnapshot,
  toggleHiddenLogin,
  togglePinnedLogin,
  type LocalAccountSnapshot,
} from './utils/localAccountStorage';
import {
  getDefaultLiveAlertsSettings,
  normalizeTwitchLogin,
  sanitizeLiveAlertsSettings,
} from './utils/liveAlertsConfig';
import { BrowseView } from './components/BrowseView';
import { ChannelInfoModal } from './components/ChannelInfoModal';
import { ChannelSidebar } from './components/ChannelSidebar';
import { FollowingView } from './components/FollowingView';
import { PinnedLivePill } from './components/PinnedLivePill';
import { PlayerView, type PlayerRemoteControls } from './components/PlayerView';
import { LoginView } from './components/LoginView';
import { KeyPromptBadge } from './components/KeyPromptBadge';
import { SearchView } from './components/SearchView';
import { SettingsView, type SettingsCategoryId } from './components/SettingsView';
import { UnfollowHoldDialog } from './components/UnfollowHoldDialog';
import { UpdateRestartBanner } from './components/UpdateRestartBanner';
import { UpdateSplashOverlay } from './components/UpdateSplashOverlay';
import {
  consumeCompletedUpdateSplash,
  persistCompletedUpdateSplash,
  removeBootSplashElement,
  sanitizeSplashVersion,
  type UpdateSplashState,
} from './utils/updateSplash';
import {
  buildResumeStreamChannel,
  consumeUpdateResumeStream,
  createUpdateResumeStream,
  persistUpdateResumeStream,
  type UpdateResumeStream,
} from './utils/updateResumeStream';
import type { PipPosition } from './utils/pipGeometry';

import {
  applyVolumeStep,
  assignGamepadBinding,
  getDefaultGamepadBindings,
  selectNextBumperChannel,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
} from './utils/gamepadBindings';

const BROWSE_TABS: readonly Exclude<AppView, 'watch'>[] = [
  'followed',
  'browse',
  'search',
  'login',
  'settings',
];

export default function App() {
  const [initialSnapshot] = useState(() => loadLocalAccountSnapshot());

  const [initialAutostart] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined') {
        return new URLSearchParams(window.location.search).get('autostart') === '1';
      }
    } catch (error: unknown) {
      logOperationError('routing.parseInitialQuery', error);
    }
    return false;
  });

  const [initialUpdateSplash] = useState<UpdateSplashState | null>(() =>
    consumeCompletedUpdateSplash()
  );
  const [initialUpdateResume] = useState<UpdateResumeStream | null>(() => {
    if (!initialUpdateSplash) return null;
    return consumeUpdateResumeStream();
  });

  const [view, setView] = useState<Exclude<AppView, 'watch'>>('followed');
  const [directoryChannels, setDirectoryChannels] = useState<StreamChannel[]>(CURATED_CHANNELS);
  const [playerChannel, setPlayerChannel] = useState<StreamChannel | null>(() => {
    if (initialUpdateResume) {
      return buildResumeStreamChannel(initialUpdateResume, createCustomChannel);
    }
    return initialAutostart ? CURATED_CHANNELS[0] : null;
  });
  const [playerVod, setPlayerVod] = useState<ChannelVod | null>(
    () => initialUpdateResume?.vod ?? null
  );
  const [playerMode, setPlayerMode] = useState<'fullscreen' | 'pip' | null>(() => {
    if (initialUpdateResume) return 'pip';
    return initialAutostart ? 'fullscreen' : null;
  });
  const [inspectedChannel, setInspectedChannel] = useState<StreamChannel | null>(null);
  const [unfollowTarget, setUnfollowTarget] = useState<StreamChannel | null>(null);
  const [playerMuted, setPlayerMuted] = useState<boolean>(Boolean(initialSnapshot.playerMuted));
  const [playerVolume, setPlayerVolume] = useState<number>(initialSnapshot.playerVolume ?? 80);
  const [volumeShortcutNonce, setVolumeShortcutNonce] = useState<number>(0);
  const [lowLatencyMode, setLowLatencyMode] = useState<boolean>(
    initialSnapshot.lowLatencyMode ?? true
  );
  const [showVideoStats, setShowVideoStats] = useState<boolean>(
    Boolean(initialSnapshot.showVideoStats)
  );
  const playerControlsRef = useRef<PlayerRemoteControls | null>(null);
  const preferencesHydratedRef = useRef<boolean>(false);
  const didMountPersistEffectRef = useRef<boolean>(false);
  const mutatedBeforeHydrateRef = useRef<boolean>(false);
  const skipNextPersistenceModeRef = useRef<'none' | 'disk-only' | 'all'>('none');
  const pendingDiskSnapshotRef = useRef<LocalAccountSnapshot | null>(null);
  const diskSaveTimerRef = useRef<number | null>(null);

  const [followedLogins, setFollowedLogins] = useState<string[]>(initialSnapshot.followedLogins);
  const [pinnedLogins, setPinnedLogins] = useState<string[]>(initialSnapshot.pinnedLogins);
  const [hiddenLogins, setHiddenLogins] = useState<string[]>(initialSnapshot.hiddenLogins);
  const pinLimitNotice: string | null = null;
  const [followedStatusMap, setFollowedStatusMap] = useState<Record<string, StreamChannel>>({});
  const [accountFollowedChannels, setAccountFollowedChannels] = useState<StreamChannel[]>([]);
  const [accountFollowedLogins, setAccountFollowedLogins] = useState<string[]>([]);
  const [unfollowedAccountLogins, setUnfollowedAccountLogins] = useState<string[]>([]);
  const [isSyncingFollowed, setIsSyncingFollowed] = useState(false);

  const [chatSettings, setChatSettings] = useState<ChatOverlaySettings>(initialSnapshot.chatSettings);
  const [liveAlerts, setLiveAlerts] = useState<LiveAlertsSettings>(
    initialSnapshot.liveAlerts ?? getDefaultLiveAlertsSettings()
  );
  const [quality, setQuality] = useState<VideoQuality>(initialSnapshot.quality);
  const [videoPreview, setVideoPreview] = useState<VideoPreviewSettings>(initialSnapshot.videoPreview);
  const [sidebarSettings, setSidebarSettings] = useState<SidebarSettings>(
    initialSnapshot.sidebarSettings
  );
  const [gamepadBindings, setGamepadBindings] = useState<GamepadBindingsConfig>(
    initialSnapshot.gamepadBindings ?? getDefaultGamepadBindings()
  );
  const [capturingBindingAction, setCapturingBindingAction] =
    useState<GamepadBindableAction | null>(null);
  const [isControllerSettingsActive, setIsControllerSettingsActive] = useState(false);
  const [isControllerWizardOpen, setIsControllerWizardOpen] = useState(false);
  const [wizardCapturedEvent, setWizardCapturedEvent] = useState<{
    buttonIndex: number;
    seq: number;
  } | null>(null);
  const wizardCaptureSeqRef = useRef(0);
  const [pipPosition, setPipPosition] = useState<PipPosition | null>(
    initialSnapshot.pipPosition ?? null
  );
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<
    SettingsCategoryId | undefined
  >(undefined);
  const [settingsNavNonce, setSettingsNavNonce] = useState(0);
  const [signedInUser, setSignedInUser] = useState<string | null>(initialSnapshot.user);

  // Server-backed OAuth state (opaque session token restored from persistent storage)
  const [oauthSessionToken, setOauthSessionToken] = useState<string | null>(
    initialSnapshot.sessionToken || null
  );
  const oauthSessionTokenRef = useRef<string | null>(oauthSessionToken);
  oauthSessionTokenRef.current = oauthSessionToken;
  const [oauthSession, setOauthSession] = useState<AuthSession | null>(null);
  const [authCapabilities, setAuthCapabilities] = useState<AuthCapabilities>(() => ({
    hasServerClientId: false,
    redirectUri:
      typeof window !== 'undefined'
        ? `${window.location.origin}/auth/twitch/callback`
        : 'http://localhost:3000/auth/twitch/callback',
  }));
  const [authCapabilitiesLoading, setAuthCapabilitiesLoading] = useState(true);

  // Silent in-app GitHub Releases updater state + animated splash overlay
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [isRestartingForUpdate, setIsRestartingForUpdate] = useState(false);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const [updateSplash, setUpdateSplash] = useState<UpdateSplashState | null>(initialUpdateSplash);
  const isPostUpdateBootRef = useRef(Boolean(initialUpdateSplash));
  const resumedStreamFromUpdateRef = useRef(Boolean(initialUpdateResume));
  const silentUpdateAttemptedRef = useRef(false);

  // Pinned stream goes-live slide-in pill state (5s min + hold while selected)
  const [pinnedLiveAlert, setPinnedLiveAlert] = useState<PinnedLiveAlert | null>(null);
  const [pinnedAlertQueue, setPinnedAlertQueue] = useState<StreamChannel[]>([]);
  const [isPinnedAlertFocused, setIsPinnedAlertFocused] = useState(false);
  const [pinnedAlertBlurredAt, setPinnedAlertBlurredAt] = useState<number | null>(null);
  const pinnedPrevLiveRef = useRef<Record<string, boolean>>({});
  const pinnedInitLoginsRef = useRef<string[]>([]);
  const [showQuitConfirm, setShowQuitConfirm] = useState(false);
  const [isQuittingApp, setIsQuittingApp] = useState(false);
  const [quitWebNotice, setQuitWebNotice] = useState<string | null>(null);
  const [isReloadingEmotes, setIsReloadingEmotes] = useState(false);
  const [emoteReloadStatus, setEmoteReloadStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const isFullscreenPlayer = Boolean(playerChannel && playerMode === 'fullscreen');
  const hasOpenModal = Boolean(
    inspectedChannel || unfollowTarget || isControllerWizardOpen || showQuitConfirm
  );
  const activeWatchLoginRef = useRef<string | null>(null);
  activeWatchLoginRef.current = isFullscreenPlayer && playerChannel ? playerChannel.login : null;
  const playerChannelRef = useRef<StreamChannel | null>(playerChannel);
  playerChannelRef.current = playerChannel;
  const playerVodRef = useRef<ChannelVod | null>(playerVod);
  playerVodRef.current = playerVod;

  const refreshAuthSession = useCallback(async (explicitToken?: string | null) => {
    try {
      const headers: Record<string, string> = {};
      const tokenToUse =
        explicitToken !== undefined ? explicitToken : oauthSessionTokenRef.current;
      if (tokenToUse) {
        headers.Authorization = `Bearer ${tokenToUse}`;
      }
      const res = await fetch('/api/auth/session', { headers, cache: 'no-store' });
      if (!res.ok) return;
      const data = await readJsonResponse<{
        capabilities?: AuthCapabilities;
        authenticated?: boolean;
        session?: AuthSession;
        sessionToken?: string;
      }>(res);
      if (!data) return;
      if (data.capabilities) {
        setAuthCapabilities(data.capabilities);
      }
      if (data.authenticated && data.session?.mode === 'oauth') {
        setOauthSession(data.session);
        if (data.sessionToken && data.sessionToken !== oauthSessionTokenRef.current) {
          oauthSessionTokenRef.current = data.sessionToken;
          setOauthSessionToken(data.sessionToken);
        }
        if (data.session.login) {
          setSignedInUser(data.session.login);
        }
      } else {
        setOauthSession(null);
      }
    } catch (error: unknown) {
      logOperationError('auth.refreshSession', error);
    } finally {
      setAuthCapabilitiesLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuthSession(oauthSessionTokenRef.current);
  }, [refreshAuthSession]);

  useEffect(() => {
    if (view === 'login' && !authCapabilities.hasServerClientId) {
      void refreshAuthSession();
    }
  }, [view, authCapabilities.hasServerClientId, refreshAuthSession]);

  // Load real currently-live Twitch streams for instant 1080p60 HLS playback and refresh every 60s
  useEffect(() => {
    let cancelled = false;
    let initialLoad = true;
    let retryTimer: number | null = null;

    const loadDirectory = async (allowRetry = false) => {
      try {
        const res = await fetch('/api/twitch/live', { cache: 'no-store' });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching live Twitch directory`);
        }
        const data = await readJsonResponse<{ channels?: StreamChannel[] }>(res);
        if (!data) {
          if (allowRetry && !cancelled && retryTimer === null) {
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              void loadDirectory(false);
            }, 3000);
          }
          return;
        }
        if (cancelled || !Array.isArray(data.channels) || data.channels.length === 0) return;
        setDirectoryChannels(data.channels);
        if (initialLoad) {
          initialLoad = false;
          setPlayerChannel((prev) =>
            prev && prev.id === CURATED_CHANNELS[0].id ? data.channels![0] : prev
          );
        }
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('twitch.fetchLiveDirectory', error);
        }
      }
    };

    void loadDirectory(true);
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDirectory(false);
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, []);

  const refreshFollowedStatuses = useCallback(async () => {
    setIsSyncingFollowed(true);
    try {
      const tasks: Array<Promise<void>> = [];

      const loginsToCheck = Array.from(new Set([...followedLogins, ...pinnedLogins]));
      if (loginsToCheck.length > 0) {
        tasks.push(
          (async () => {
            const res = await fetch('/api/twitch/channels/status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ logins: loginsToCheck }),
            });
            if (!res.ok) return;
            const data = await readJsonResponse<{ channels?: StreamChannel[] }>(res);
            if (!data || !Array.isArray(data.channels)) return;
            const nextMap: Record<string, StreamChannel> = {};
            for (const ch of data.channels) {
              nextMap[ch.login] = ch;
            }
            setFollowedStatusMap(nextMap);
          })()
        );
      } else {
        setFollowedStatusMap({});
      }

      if (oauthSession?.mode === 'oauth') {
        tasks.push(
          (async () => {
            const headers: Record<string, string> = {};
            if (oauthSessionToken) {
              headers.Authorization = `Bearer ${oauthSessionToken}`;
            }
            const res = await fetch('/api/twitch/followed', {
              headers,
              cache: 'no-store',
            });
            if (!res.ok) return;
            const data = await readJsonResponse<{
              channels?: StreamChannel[];
              followedLogins?: string[];
            }>(res);
            if (data && Array.isArray(data.channels)) {
              setAccountFollowedChannels(data.channels);
            }
            if (data && Array.isArray(data.followedLogins)) {
              setAccountFollowedLogins(
                data.followedLogins.map((l) => normalizeLogin(l)).filter(Boolean)
              );
            }
          })()
        );
      } else {
        setAccountFollowedChannels([]);
        setAccountFollowedLogins([]);
      }

      await Promise.all(tasks);
    } catch (error: unknown) {
      logOperationError('twitch.refreshFollowedStatuses', error);
    } finally {
      setIsSyncingFollowed(false);
    }
  }, [followedLogins, pinnedLogins, oauthSession?.mode, oauthSessionToken]);

  useEffect(() => {
    void refreshFollowedStatuses();
  }, [refreshFollowedStatuses]);

  // Background polling every 45s while channels are pinned so newly-live pinned streams notify cleanly
  useEffect(() => {
    if (pinnedLogins.length === 0) {
      pinnedPrevLiveRef.current = {};
      pinnedInitLoginsRef.current = [];
      return undefined;
    }

    const pollNow = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void refreshFollowedStatuses();
    };

    const interval = window.setInterval(pollNow, 45_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshFollowedStatuses();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pinnedLogins.length, refreshFollowedStatuses]);

  // Detect offline -> live transitions for pinned channels and trigger slide-in pill notifications
  useEffect(() => {
    if (pinnedLogins.length === 0) return;

    const mergedByLogin: Record<string, StreamChannel | undefined> = { ...followedStatusMap };
    for (const ch of accountFollowedChannels) {
      mergedByLogin[ch.login] = { ...ch, isLive: true };
    }

    const result = evaluatePinnedLiveTransitions({
      pinnedLogins,
      channelsByLogin: mergedByLogin,
      previousLiveByLogin: pinnedPrevLiveRef.current,
      initializedLogins: pinnedInitLoginsRef.current,
      activeWatchLogin: activeWatchLoginRef.current,
    });

    pinnedPrevLiveRef.current = result.nextLiveByLogin;
    pinnedInitLoginsRef.current = result.nextInitializedLogins;

    if (result.newlyLiveChannels.length > 0) {
      setPinnedAlertQueue((prev) => {
        const existing = new Set(prev.map((c) => c.login));
        const additions = result.newlyLiveChannels.filter((c) => !existing.has(c.login));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    }
  }, [pinnedLogins, followedStatusMap, accountFollowedChannels]);

  // Dequeue next pinned-live alert when no pill is currently visible
  useEffect(() => {
    if (pinnedLiveAlert || pinnedAlertQueue.length === 0) return;
    const [nextChannel, ...rest] = pinnedAlertQueue;
    setPinnedAlertQueue(rest);
    setIsPinnedAlertFocused(false);
    setPinnedAlertBlurredAt(null);
    setPinnedLiveAlert({
      channel: nextChannel,
      triggeredAt: Date.now(),
    });
  }, [pinnedLiveAlert, pinnedAlertQueue]);

  // Enforce >= 5s minimum display duration and pause dismissal indefinitely while focused/selected
  useEffect(() => {
    if (!pinnedLiveAlert) return undefined;
    const delayMs = computePinnedAlertDismissDelayMs({
      triggeredAt: pinnedLiveAlert.triggeredAt,
      now: Date.now(),
      isFocused: isPinnedAlertFocused,
      blurredAt: pinnedAlertBlurredAt,
    });
    if (delayMs === null) return undefined;

    const timer = window.setTimeout(() => {
      setPinnedLiveAlert(null);
      setIsPinnedAlertFocused(false);
      setPinnedAlertBlurredAt(null);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [pinnedLiveAlert, isPinnedAlertFocused, pinnedAlertBlurredAt]);

  // Fetch updater status on boot and silently stage compatible GitHub Releases updates inside AppImage
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/updates/status', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const initial = await readJsonResponse<AppUpdateStatus>(res);
        if (!initial || cancelled) return;
        setUpdateStatus(initial);

        if (
          !silentUpdateAttemptedRef.current &&
          initial.runtimeMode === 'electron' &&
          initial.githubRepo &&
          !initial.pendingRestartVersion
        ) {
          silentUpdateAttemptedRef.current = true;
          const checkRes = await fetch('/api/updates/check', { method: 'POST' });
          const checkedPayload = (await checkRes.json().catch(() => null)) as
            | (AppUpdateStatus & { error?: string; status?: AppUpdateStatus })
            | null;
          if (cancelled) return;
          if (!checkRes.ok) {
            if (checkedPayload?.status) setUpdateStatus(checkedPayload.status);
            return;
          }
          if (!checkedPayload) return;
          setUpdateStatus(checkedPayload);

          if (
            checkedPayload.updateAvailable &&
            checkedPayload.updateSource === 'release' &&
            !checkedPayload.requiresNativeUpdate &&
            checkedPayload.canSelfPatch
          ) {
            const installRes = await fetch('/api/updates/install', { method: 'POST' });
            const installPayload = (await installRes.json().catch(() => null)) as
              | (AppUpdateStatus & { error?: string; status?: AppUpdateStatus })
              | null;
            if (cancelled) return;
            if (!installRes.ok) {
              if (installPayload?.status) setUpdateStatus(installPayload.status);
              if (installPayload?.error) setUpdateActionError(installPayload.error);
              return;
            }
            if (installPayload) {
              setUpdateStatus(installPayload);
            }
          }
        }
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('updates.initialCheck', error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    setIsCheckingUpdates(true);
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as AppUpdateStatus & { error?: string; status?: AppUpdateStatus };
      if (!res.ok) {
        if (data.status) setUpdateStatus(data.status);
        setUpdateActionError(data.error || 'Unable to check GitHub Releases.');
        return;
      }
      setUpdateStatus(data);
    } catch (error: unknown) {
      logOperationError('updates.check', error);
      setUpdateActionError('Failed to check GitHub Releases.');
    } finally {
      setIsCheckingUpdates(false);
    }
  }, []);

  const handoffAckSentRef = useRef(false);

  useEffect(() => {
    removeBootSplashElement();
    if (!handoffAckSentRef.current && updateSplash?.fromServerHandoff) {
      handoffAckSentRef.current = true;
      const rafId = window.requestAnimationFrame(() => {
        void fetch('/api/updates/handoff-ack', { method: 'POST' }).catch(() => undefined);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [updateSplash?.fromServerHandoff]);

  useEffect(() => {
    if (updateSplash?.phase !== 'complete') return undefined;
    const timer = window.setTimeout(() => {
      setUpdateSplash((curr) => (curr?.phase === 'complete' ? null : curr));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [updateSplash?.phase]);

  // After an update restart, reopen the previously playing stream in PiP (covering both
  // same-origin reloads and Electron relaunches where the local port changed).
  useEffect(() => {
    if (!isPostUpdateBootRef.current) return undefined;
    let cancelled = false;

    const hydrateLiveChannel = async (login: string) => {
      try {
        const res = await fetch('/api/twitch/channels/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ logins: [login] }),
        });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as { channels?: StreamChannel[] };
        const hydrated = payload.channels?.find(
          (ch) => normalizeLogin(ch.login) === login
        );
        if (!hydrated || cancelled) return;
        setPlayerChannel((prev) =>
          prev && normalizeLogin(prev.login) === login
            ? { ...prev, ...hydrated, isLive: hydrated.isLive !== false }
            : prev
        );
      } catch {
        // non-fatal metadata hydration
      }
    };

    if (initialUpdateResume && !initialUpdateResume.vod) {
      void hydrateLiveChannel(initialUpdateResume.login);
    }

    void (async () => {
      try {
        const res = await fetch('/api/updates/resume-stream', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { resumeStream?: UpdateResumeStream | null };
        const serverResume = data.resumeStream;
        if (!serverResume || cancelled || resumedStreamFromUpdateRef.current) return;
        resumedStreamFromUpdateRef.current = true;
        if (playerChannelRef.current) return;
        setPlayerChannel(buildResumeStreamChannel(serverResume, createCustomChannel));
        setPlayerVod(serverResume.vod ?? null);
        setPlayerMode('pip');
        if (!serverResume.vod) {
          void hydrateLiveChannel(serverResume.login);
        }
      } catch {
        // non-fatal resume fetch
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialUpdateResume]);

  const applyStagedUpdateWithSplash = useCallback(
    async (fromVer: string, toVer: string) => {
      const fromVersion = sanitizeSplashVersion(fromVer);
      const toVersion = sanitizeSplashVersion(toVer, fromVersion);
      setIsRestartingForUpdate(true);
      setUpdateActionError(null);
      setUpdateSplash({
        phase: 'applying',
        fromVersion,
        toVersion,
      });

      const resumeStream = createUpdateResumeStream(
        playerChannelRef.current,
        playerVodRef.current
      );
      persistUpdateResumeStream(resumeStream);

      // Let the overlay fade in cleanly before closing/restarting the app
      await new Promise((resolve) => window.setTimeout(resolve, 260));

      try {
        const res = await fetch('/api/updates/restart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resumeStream }),
        });
        const data = (await res.json()) as { restarting?: boolean };
        if (!data.restarting) {
          persistCompletedUpdateSplash(fromVersion, toVersion);
          window.location.reload();
          return;
        }
        window.setTimeout(() => {
          persistUpdateResumeStream(null);
          setIsRestartingForUpdate(false);
          setUpdateSplash(null);
          setUpdateActionError(
            'Update is staged. If CouchCast did not reload automatically, reopen the app to apply it.'
          );
        }, 15000);
      } catch (error: unknown) {
        logOperationError('updates.restart', error);
        persistUpdateResumeStream(null);
        setIsRestartingForUpdate(false);
        setUpdateSplash(null);
        setUpdateActionError(
          'Could not apply the update automatically. Reopen CouchCast to finish updating.'
        );
      }
    },
    []
  );

  const handleInstallUpdate = useCallback(async () => {
    const fromVersion = sanitizeSplashVersion(updateStatus?.currentVersion, '1.0.0');
    setIsInstallingUpdate(true);
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/install', { method: 'POST' });
      const data = (await res.json()) as AppUpdateStatus & { error?: string; status?: AppUpdateStatus };
      if (!res.ok) {
        if (data.status) setUpdateStatus(data.status);
        setUpdateActionError(data.error || 'Failed to download and verify update bundle.');
        return;
      }
      setUpdateStatus(data);
      if (data.canSelfPatch && data.pendingRestartVersion) {
        setIsInstallingUpdate(false);
        await applyStagedUpdateWithSplash(fromVersion, data.pendingRestartVersion);
        return;
      }
    } catch (error: unknown) {
      logOperationError('updates.install', error);
      setUpdateActionError('Failed to download update bundle.');
    } finally {
      setIsInstallingUpdate(false);
    }
  }, [updateStatus?.currentVersion, applyStagedUpdateWithSplash]);

  const handleRestoreBuiltinUpdate = useCallback(async () => {
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/restore', { method: 'POST' });
      if (!res.ok) return;
      const data = (await res.json()) as AppUpdateStatus;
      setUpdateStatus(data);
    } catch (error: unknown) {
      logOperationError('updates.restore', error);
    }
  }, []);

  const handleRestartToUpdate = useCallback(async () => {
    const fromVersion = sanitizeSplashVersion(updateStatus?.currentVersion, '1.0.0');
    const toVersion = sanitizeSplashVersion(
      updateStatus?.pendingRestartVersion || updateStatus?.latestVersion,
      fromVersion
    );
    await applyStagedUpdateWithSplash(fromVersion, toVersion);
  }, [
    updateStatus?.currentVersion,
    updateStatus?.pendingRestartVersion,
    updateStatus?.latestVersion,
    applyStagedUpdateWithSplash,
  ]);

  // Keep CSS custom property synced for resizable desktop sidebar width without inline element styles
  useEffect(() => {
    try {
      document.documentElement.style.setProperty(
        '--cc-sidebar-w',
        `${clampSidebarWidth(sidebarSettings.widthPx)}px`
      );
    } catch {
      // ignore SSR/non-DOM environments
    }
  }, [sidebarSettings.widthPx]);

  // Hydrate saved settings, pinned streams, chat delay, and account session from disk once on boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/preferences', { cache: 'no-store' });
        if (!res.ok || cancelled) {
          preferencesHydratedRef.current = true;
          return;
        }
        const data = await readJsonResponse<{
          hasSavedState?: boolean;
          snapshot?: LocalAccountSnapshot;
        }>(res);
        if (!data || cancelled) {
          preferencesHydratedRef.current = true;
          return;
        }

        if (data.hasSavedState && data.snapshot && !mutatedBeforeHydrateRef.current) {
          const saved = data.snapshot;
          skipNextPersistenceModeRef.current = 'disk-only';
          setFollowedLogins(saved.followedLogins);
          setPinnedLogins(saved.pinnedLogins);
          setHiddenLogins(saved.hiddenLogins);
          setChatSettings(saved.chatSettings);
          setLiveAlerts(saved.liveAlerts ?? getDefaultLiveAlertsSettings());
          setQuality(saved.quality);
          setVideoPreview(saved.videoPreview);
          setSidebarSettings(saved.sidebarSettings);
          setGamepadBindings(saved.gamepadBindings ?? getDefaultGamepadBindings());
          setLowLatencyMode(saved.lowLatencyMode ?? true);
          setShowVideoStats(Boolean(saved.showVideoStats));
          setPlayerVolume(saved.playerVolume ?? 80);
          setPlayerMuted(Boolean(saved.playerMuted));
          setPipPosition(saved.pipPosition ?? null);
          setSignedInUser(saved.user);
          if (saved.sessionToken) {
            oauthSessionTokenRef.current = saved.sessionToken;
            setOauthSessionToken(saved.sessionToken);
            void refreshAuthSession(saved.sessionToken);
          }
          saveLocalAccountSnapshot(saved);
        } else if (mutatedBeforeHydrateRef.current) {
          // User already changed a setting before hydration returned: persist their latest state to disk
          const latestLocal = loadLocalAccountSnapshot();
          void fetch('/api/preferences', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snapshot: latestLocal }),
          }).catch(() => undefined);
        } else {
          // First boot with disk store: seed disk with current snapshot if user already customized localStorage
          const initialLocal = loadLocalAccountSnapshot();
          const hasLocalCustom =
            initialLocal.pinnedLogins.length > 0 ||
            initialLocal.hiddenLogins.length > 0 ||
            Boolean(initialLocal.user) ||
            Boolean(initialLocal.sessionToken) ||
            (initialLocal.chatSettings.chatDelaySeconds ?? 0) > 0 ||
            initialLocal.chatSettings.mode !== 'overlay';
          if (hasLocalCustom) {
            void fetch('/api/preferences', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ snapshot: initialLocal }),
            }).catch(() => undefined);
          }
        }
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('preferences.hydrate', error);
        }
      } finally {
        if (!cancelled) {
          preferencesHydratedRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshAuthSession]);

  // Flush any pending disk preference save on page hide / app close
  useEffect(() => {
    const flushPendingToDisk = () => {
      const pending = pendingDiskSnapshotRef.current;
      if (!pending) return;
      pendingDiskSnapshotRef.current = null;
      if (diskSaveTimerRef.current !== null) {
        window.clearTimeout(diskSaveTimerRef.current);
        diskSaveTimerRef.current = null;
      }
      try {
        void fetch('/api/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ snapshot: pending }),
          keepalive: true,
        });
      } catch {
        // ignore unload errors
      }
    };
    window.addEventListener('pagehide', flushPendingToDisk);
    window.addEventListener('beforeunload', flushPendingToDisk);
    return () => {
      window.removeEventListener('pagehide', flushPendingToDisk);
      window.removeEventListener('beforeunload', flushPendingToDisk);
    };
  }, []);

  // Persist user preferences, chat delay, pinned streams, overlay layout, and account session
  useEffect(() => {
    const snapshot: LocalAccountSnapshot = {
      user: signedInUser || oauthSession?.login || null,
      authMode: oauthSession?.mode === 'oauth' ? 'oauth' : signedInUser ? 'local' : 'anonymous',
      sessionToken: oauthSessionToken,
      followedLogins,
      pinnedLogins,
      hiddenLogins,
      chatSettings,
      quality,
      videoPreview,
      sidebarSettings,
      gamepadBindings,
      lowLatencyMode,
      showVideoStats,
      playerVolume,
      playerMuted,
      pipPosition,
      liveAlerts,
    };
    if (skipNextPersistenceModeRef.current === 'all') {
      skipNextPersistenceModeRef.current = 'none';
      return;
    }

    saveLocalAccountSnapshot(snapshot);

    if (!preferencesHydratedRef.current) {
      if (didMountPersistEffectRef.current) {
        mutatedBeforeHydrateRef.current = true;
      } else {
        didMountPersistEffectRef.current = true;
      }
      return;
    }
    didMountPersistEffectRef.current = true;

    if (skipNextPersistenceModeRef.current === 'disk-only') {
      skipNextPersistenceModeRef.current = 'none';
      return;
    }

    pendingDiskSnapshotRef.current = snapshot;
    if (diskSaveTimerRef.current !== null) {
      window.clearTimeout(diskSaveTimerRef.current);
    }
    diskSaveTimerRef.current = window.setTimeout(() => {
      diskSaveTimerRef.current = null;
      const toSave = pendingDiskSnapshotRef.current;
      pendingDiskSnapshotRef.current = null;
      if (!toSave) return;
      void fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: toSave }),
      }).catch((err: unknown) => {
        logOperationError('preferences.persist', err);
      });
    }, 120);
  }, [
    signedInUser,
    oauthSession?.mode,
    oauthSession?.login,
    oauthSessionToken,
    followedLogins,
    pinnedLogins,
    hiddenLogins,
    chatSettings,
    quality,
    videoPreview,
    sidebarSettings,
    gamepadBindings,
    lowLatencyMode,
    showVideoStats,
    playerVolume,
    playerMuted,
    pipPosition,
    liveAlerts,
  ]);

  const handleSelectChannel = useCallback((channel: StreamChannel) => {
    setPlayerVod(null);
    setPlayerChannel(channel);
    setPlayerMode('fullscreen');
  }, []);

  const handleOpenWatchByLogin = useCallback(
    (rawLogin: string) => {
      const cleanLogin = normalizeTwitchLogin(rawLogin);
      if (!cleanLogin) return;
      const existing =
        followedStatusMap[cleanLogin] ||
        accountFollowedChannels.find((ch) => ch.login.toLowerCase() === cleanLogin) ||
        directoryChannels.find((ch) => ch.login.toLowerCase() === cleanLogin) ||
        CURATED_CHANNELS.find((ch) => ch.login.toLowerCase() === cleanLogin);
      const target = existing || createCustomChannel(cleanLogin);
      setPlayerVod(null);
      setPlayerChannel(target);
      setPlayerMode('fullscreen');
    },
    [followedStatusMap, accountFollowedChannels, directoryChannels]
  );

  // Follow an outgoing raid inside the exact same player layout (keeps fullscreen vs PiP, chat mode, volume, and quality)
  const handleFollowRaid = useCallback(
    (target: OutgoingRaidTarget) => {
      const cleanLogin = normalizeTwitchLogin(target.toLogin);
      if (!cleanLogin) return;

      const existing =
        followedStatusMap[cleanLogin] ||
        accountFollowedChannels.find((ch) => ch.login.toLowerCase() === cleanLogin) ||
        directoryChannels.find((ch) => ch.login.toLowerCase() === cleanLogin) ||
        CURATED_CHANNELS.find((ch) => ch.login.toLowerCase() === cleanLogin);

      const immediateTarget: StreamChannel = existing
        ? { ...existing, isLive: true }
        : {
            ...createCustomChannel(cleanLogin),
            displayName: target.toDisplayName || cleanLogin,
            isLive: true,
          };

      setPlayerVod(null);
      setPlayerChannel(immediateTarget);

      // Hydrate live title, game, viewer count, and avatar in the background
      void (async () => {
        try {
          const res = await fetch('/api/twitch/channels/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ logins: [cleanLogin] }),
          });
          if (!res.ok) return;
          const payload = (await res.json()) as { channels?: StreamChannel[] };
          const hydrated = payload.channels?.find(
            (ch) => normalizeLogin(ch.login) === cleanLogin
          );
          if (!hydrated) return;
          setPlayerChannel((prev) =>
            prev && normalizeLogin(prev.login) === cleanLogin
              ? { ...prev, ...hydrated, isLive: hydrated.isLive !== false }
              : prev
          );
        } catch {
          // keep immediate target if metadata hydration fails
        }
      })();
    },
    [followedStatusMap, accountFollowedChannels, directoryChannels]
  );

  // Open directly into fullscreen playback when launched via couchcast://watch/<login> or ?watch=<login>
  const initialWatchHandledRef = useRef(false);
  useEffect(() => {
    if (initialWatchHandledRef.current) return;
    initialWatchHandledRef.current = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawWatch = params.get('watch') || params.get('channel');
      const cleanLogin = normalizeTwitchLogin(rawWatch);
      if (cleanLogin) {
        params.delete('watch');
        params.delete('channel');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
        handleOpenWatchByLogin(cleanLogin);
      }
    } catch {
      // ignore malformed URL params
    }
  }, [handleOpenWatchByLogin]);

  // Listen for live single-instance deep-link handoffs from Electron while CouchCast is already open
  useEffect(() => {
    const onOpenWatchEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ login?: unknown }>).detail;
      const cleanLogin = normalizeTwitchLogin(detail?.login);
      if (cleanLogin) {
        handleOpenWatchByLogin(cleanLogin);
      }
    };
    window.addEventListener('couchcast:open-watch', onOpenWatchEvent);
    return () => {
      window.removeEventListener('couchcast:open-watch', onOpenWatchEvent);
    };
  }, [handleOpenWatchByLogin]);

  const handleUpdateLiveAlerts = useCallback((patch: Partial<LiveAlertsSettings>) => {
    setLiveAlerts((prev) => sanitizeLiveAlertsSettings({ ...prev, ...patch }));
  }, []);

  const handleWatchVod = useCallback((channel: StreamChannel, vod: ChannelVod) => {
    setPlayerChannel(channel);
    setPlayerVod(vod);
    setPlayerMode('fullscreen');
  }, []);

  const handleLeavePlayerToPip = useCallback(() => {
    if (!playerChannel) return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl?.closest('[data-testid="player-stage"]')) {
      activeEl.blur();
    }
    setPlayerMode('pip');
  }, [playerChannel]);

  const handleOpenNotificationSettings = useCallback(() => {
    handleLeavePlayerToPip();
    setSettingsInitialCategory('notifications');
    setSettingsNavNonce((n) => n + 1);
    setView('settings');
  }, [handleLeavePlayerToPip]);

  const handleExpandFromPip = useCallback(() => {
    if (!playerChannel) return;
    setPlayerMode('fullscreen');
  }, [playerChannel]);

  const handleClosePip = useCallback(() => {
    setPlayerMode(null);
    setPlayerChannel(null);
    setPlayerVod(null);
  }, []);

  const accountFollowedEntries = useMemo(
    () => [
      ...accountFollowedChannels,
      ...accountFollowedLogins.map((login) => ({ login })),
    ],
    [accountFollowedChannels, accountFollowedLogins]
  );

  const effectiveFollowedLogins = useMemo(
    () => mergeFollowedLogins(followedLogins, accountFollowedEntries, unfollowedAccountLogins),
    [followedLogins, accountFollowedEntries, unfollowedAccountLogins]
  );

  const handleToggleFollow = useCallback(
    (channel: StreamChannel) => {
      const clean = normalizeLogin(channel.login);
      if (!clean) return;
      const currentlyFollowed = isChannelFollowed(
        channel,
        followedLogins,
        accountFollowedEntries,
        unfollowedAccountLogins
      );
      if (currentlyFollowed) {
        setFollowedLogins((prev) => prev.filter((item) => normalizeLogin(item) !== clean));
        if (
          channel.isAccountFollow ||
          accountFollowedEntries.some((entry) => normalizeLogin(entry.login) === clean)
        ) {
          setUnfollowedAccountLogins((prev) =>
            isLoginInList(prev, clean) ? prev : [...prev, clean]
          );
        }
      } else {
        setFollowedLogins((prev) => (isLoginInList(prev, clean) ? prev : [...prev, clean]));
        setUnfollowedAccountLogins((prev) => prev.filter((item) => normalizeLogin(item) !== clean));
      }
    },
    [followedLogins, accountFollowedEntries, unfollowedAccountLogins]
  );

  const handleUnfollow = useCallback(
    (login: string) => {
      const clean = normalizeLogin(login);
      if (!clean) return;
      setFollowedLogins((prev) => prev.filter((item) => normalizeLogin(item) !== clean));
      if (accountFollowedEntries.some((entry) => normalizeLogin(entry.login) === clean)) {
        setUnfollowedAccountLogins((prev) =>
          isLoginInList(prev, clean) ? prev : [...prev, clean]
        );
      }
    },
    [accountFollowedEntries]
  );

  const handleTogglePin = useCallback(
    (login: string) => {
      const result = togglePinnedLogin(pinnedLogins, login);
      setPinnedLogins(result.pinned);
    },
    [pinnedLogins]
  );

  const handleToggleHide = useCallback((login: string) => {
    setHiddenLogins((prev) => toggleHiddenLogin(prev, login).hidden);
  }, []);

  const handleUnhideChannel = useCallback((login: string) => {
    const clean = login.trim().toLowerCase();
    setHiddenLogins((prev) => prev.filter((item) => item.toLowerCase() !== clean));
  }, []);

  const handleUnhideAllChannels = useCallback(() => {
    setHiddenLogins([]);
  }, []);

  const handleUpdateChatSettings = useCallback((patch: Partial<ChatOverlaySettings>) => {
    setChatSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleForceReloadEmotes = useCallback(async () => {
    if (isReloadingEmotes) return;
    setIsReloadingEmotes(true);
    setEmoteReloadStatus(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (oauthSessionTokenRef.current) {
        headers.Authorization = `Bearer ${oauthSessionTokenRef.current}`;
      }
      const activeCh = activeWatchLoginRef.current || playerChannel?.login || null;
      const res = await fetch('/api/bttv/reload', {
        method: 'POST',
        headers,
        cache: 'no-store',
        body: JSON.stringify({ channelLogin: activeCh }),
      });
      const data = await readJsonResponse<EmoteReloadApiResponse>(res);
      if (!res.ok) {
        setEmoteReloadStatus(formatEmoteReloadStatusMessage({ ok: false }));
      } else {
        setEmoteReloadStatus(
          formatEmoteReloadStatusMessage(data, playerChannel?.displayName ?? activeCh)
        );
      }
      window.dispatchEvent(
        new CustomEvent('couchcast:reload-emotes', {
          detail: { channelLogin: activeCh, ts: Date.now() },
        })
      );
    } catch (error: unknown) {
      logOperationError('emotes.forceReload', error);
      setEmoteReloadStatus(formatEmoteReloadStatusMessage({ ok: false }));
      window.dispatchEvent(new CustomEvent('couchcast:reload-emotes'));
    } finally {
      setIsReloadingEmotes(false);
    }
  }, [isReloadingEmotes, playerChannel?.login, playerChannel?.displayName]);

  const handleUpdateVideoPreview = useCallback((patch: Partial<VideoPreviewSettings>) => {
    setVideoPreview((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleUpdateSidebarSettings = useCallback((patch: Partial<SidebarSettings>) => {
    setSidebarSettings((prev) => ({
      ...prev,
      ...patch,
      widthPx: clampSidebarWidth(patch.widthPx ?? prev.widthPx),
    }));
  }, []);

  const handleResizeSidebar = useCallback((widthPx: number) => {
    const nextWidth = clampSidebarWidth(widthPx);
    setSidebarSettings((prev) =>
      prev.widthPx === nextWidth ? prev : { ...prev, widthPx: nextWidth }
    );
  }, []);

  const handleResetDefaults = useCallback(() => {
    const defaults = getDefaultLocalSnapshot();
    setQuality(defaults.quality);
    setChatSettings(defaults.chatSettings);
    setLiveAlerts(defaults.liveAlerts ?? getDefaultLiveAlertsSettings());
    setVideoPreview(defaults.videoPreview);
    setSidebarSettings(defaults.sidebarSettings);
    setGamepadBindings(defaults.gamepadBindings ?? getDefaultGamepadBindings());
    setLowLatencyMode(defaults.lowLatencyMode ?? true);
    setShowVideoStats(Boolean(defaults.showVideoStats));
    setPipPosition(defaults.pipPosition ?? null);
    setCapturingBindingAction(null);
  }, []);

  const handleDeleteAllSavedInfo = useCallback(async () => {
    try {
      if (oauthSession?.mode === 'oauth') {
        const headers: Record<string, string> = {};
        if (oauthSessionToken) {
          headers.Authorization = `Bearer ${oauthSessionToken}`;
        }
        await fetch('/api/auth/logout', { method: 'POST', headers });
      }
    } catch (error: unknown) {
      logOperationError('auth.deleteAllLogout', error);
    }

    clearAllCouchCastStorage();
    try {
      for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith('couchcast.')) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore storage cleanup errors
    }

    pendingDiskSnapshotRef.current = null;
    if (diskSaveTimerRef.current !== null) {
      window.clearTimeout(diskSaveTimerRef.current);
      diskSaveTimerRef.current = null;
    }
    try {
      await fetch('/api/preferences', { method: 'DELETE' });
    } catch (error: unknown) {
      logOperationError('preferences.deleteAll', error);
    }

    const defaults = getDefaultLocalSnapshot();
    skipNextPersistenceModeRef.current = 'all';
    setPlayerMode(null);
    setPlayerChannel(null);
    setPlayerVod(null);
    setInspectedChannel(null);
    setUnfollowTarget(null);
    setOauthSessionToken(null);
    setOauthSession(null);
    setAccountFollowedChannels([]);
    setAccountFollowedLogins([]);
    setUnfollowedAccountLogins([]);
    setSignedInUser(null);
    setFollowedLogins(defaults.followedLogins);
    setPinnedLogins(defaults.pinnedLogins);
    setHiddenLogins(defaults.hiddenLogins);
    setChatSettings(defaults.chatSettings);
    setLiveAlerts(defaults.liveAlerts ?? getDefaultLiveAlertsSettings());
    setQuality(defaults.quality);
    setVideoPreview(defaults.videoPreview);
    setSidebarSettings(defaults.sidebarSettings);
    setGamepadBindings(defaults.gamepadBindings ?? getDefaultGamepadBindings());
    setLowLatencyMode(defaults.lowLatencyMode ?? true);
    setShowVideoStats(Boolean(defaults.showVideoStats));
    setCapturingBindingAction(null);
    setPlayerVolume(defaults.playerVolume ?? 80);
    setPlayerMuted(Boolean(defaults.playerMuted));
    setPipPosition(defaults.pipPosition ?? null);
  }, [oauthSession?.mode, oauthSessionToken]);

  const handleOpenQuitConfirm = useCallback(() => {
    setQuitWebNotice(null);
    setShowQuitConfirm(true);
  }, []);

  const handleConfirmQuitApp = useCallback(async () => {
    if (isQuittingApp) return;
    setIsQuittingApp(true);
    setQuitWebNotice(null);
    setPlayerMode(null);
    setPlayerChannel(null);
    setPlayerVod(null);
    try {
      const res = await fetch('/api/app/quit', { method: 'POST' });
      const data = (await readJsonResponse(res)) as { ok?: boolean; mode?: string } | null;
      if (data?.mode === 'web') {
        try {
          window.close();
        } catch {
          // ignore browser tab close restriction
        }
        setQuitWebNotice('Playback stopped. You can close this browser tab now.');
        setIsQuittingApp(false);
      }
    } catch (error: unknown) {
      logOperationError('app.quit', error);
      try {
        window.close();
      } catch {
        // ignore
      }
      setQuitWebNotice('Could not close the window automatically. You can close this window safely.');
      setIsQuittingApp(false);
    }
  }, [isQuittingApp]);

  const handleRegisterPlayerControls = useCallback((controls: PlayerRemoteControls | null) => {
    playerControlsRef.current = controls;
  }, []);

  const visibleDirectoryChannels = useMemo(() => {
    if (hiddenLogins.length === 0) return directoryChannels;
    const hiddenSet = new Set(hiddenLogins.map((h) => h.toLowerCase()));
    return directoryChannels.filter((ch) => !hiddenSet.has(ch.login.toLowerCase()));
  }, [directoryChannels, hiddenLogins]);

  const followedChannelsRef = useRef<StreamChannel[]>([]);

  const handleBumper = useCallback(
    (delta: -1 | 1) => {
      if (hasOpenModal) return;
      if (isFullscreenPlayer && playerChannel) {
        const nextFollowed = selectNextBumperChannel({
          enabled: Boolean(gamepadBindings.bumperSwitchFollowedLive),
          currentLogin: playerChannel.login,
          followedChannels: followedChannelsRef.current,
          delta,
        });
        if (nextFollowed) {
          setPlayerVod(null);
          setPlayerChannel(nextFollowed);
        }
        return;
      }
      if (!BROWSE_TABS.includes(view)) {
        setView(delta > 0 ? 'followed' : 'settings');
        return;
      }
      const nextTab = cycleTabOrder(BROWSE_TABS, view, delta);
      setView(nextTab);
    },
    [
      hasOpenModal,
      isFullscreenPlayer,
      playerChannel,
      gamepadBindings.bumperSwitchFollowedLive,
      view,
    ]
  );

  const handleAdjustVolume = useCallback(
    (direction: 1 | -1) => {
      const next = applyVolumeStep(
        playerVolume,
        playerMuted,
        direction,
        gamepadBindings.volumeStepPercent
      );
      setPlayerVolume(next.volume);
      setPlayerMuted(next.isMuted);
      setVolumeShortcutNonce((n) => n + 1);
    },
    [playerVolume, playerMuted, gamepadBindings.volumeStepPercent]
  );

  const handleFocusSidebar = useCallback(() => {
    if (hasOpenModal) return;
    if (isFullscreenPlayer) {
      playerControlsRef.current?.toggleMute();
      return;
    }
    const firstSidebarFocusable = document.querySelector<HTMLElement>(
      '[data-testid="channel-sidebar"] .tv-focusable'
    );
    if (firstSidebarFocusable) {
      try {
        document.documentElement.dataset.inputMode = 'remote';
      } catch {
        // ignore
      }
      firstSidebarFocusable.focus({ preventScroll: true });
      firstSidebarFocusable.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
  }, [hasOpenModal, isFullscreenPlayer]);

  const handleSelectPipShortcut = useCallback(() => {
    if (hasOpenModal) return;
    if (isFullscreenPlayer) {
      playerControlsRef.current?.cycleChatMode();
      return;
    }
    if (playerMode === 'pip') {
      const pipExpand = document.querySelector<HTMLElement>('[data-testid="pip-expand-btn"]');
      if (pipExpand) {
        try {
          document.documentElement.dataset.inputMode = 'remote';
        } catch {
          // ignore
        }
        pipExpand.focus({ preventScroll: true });
      }
    }
  }, [hasOpenModal, isFullscreenPlayer, playerMode]);

  const handleGlobalBack = useCallback(() => {
    const activeInput = document.activeElement as HTMLInputElement | null;
    if (
      activeInput &&
      activeInput.tagName === 'INPUT' &&
      activeInput.type === 'range' &&
      activeInput.dataset.tvRangeEditing === 'true'
    ) {
      activeInput.dataset.tvRangeEditing = 'false';
      activeInput.dispatchEvent(
        new CustomEvent('couchcast:range-editing-change', {
          detail: { editing: false },
          bubbles: true,
        })
      );
      return;
    }
    if (document.querySelector('[data-testid="controller-map-expanded-modal"]')) {
      window.dispatchEvent(new CustomEvent('couchcast:close-controller-map'));
      return;
    }
    if (showQuitConfirm) {
      if (!isQuittingApp) {
        setShowQuitConfirm(false);
        setQuitWebNotice(null);
      }
      return;
    }
    if (unfollowTarget) {
      setUnfollowTarget(null);
      return;
    }
    if (inspectedChannel) {
      setInspectedChannel(null);
      return;
    }
    if (isFullscreenPlayer) {
      if (playerControlsRef.current) {
        playerControlsRef.current.handleBack();
      } else {
        handleLeavePlayerToPip();
      }
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl?.closest('[data-tv-isolated-region="pip"]')) {
      const target =
        document.querySelector<HTMLElement>('header [aria-current="page"]') ??
        document.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
      if (target) {
        target.focus({ preventScroll: true });
      } else {
        activeEl.blur();
      }
      return;
    }

    const inHeader = Boolean(activeEl?.closest('header'));
    if (!inHeader) {
      const currentTabBtn = document.querySelector<HTMLElement>('header [aria-current="page"]');
      if (currentTabBtn) {
        currentTabBtn.focus({ preventScroll: true });
        currentTabBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
    }

    if (view !== 'followed') {
      setView('followed');
    }
  }, [
    showQuitConfirm,
    isQuittingApp,
    unfollowTarget,
    inspectedChannel,
    isFullscreenPlayer,
    handleLeavePlayerToPip,
    view,
  ]);

  const spatialNav = useSpatialNavigation({
    activeViewKey: `${isFullscreenPlayer ? `watch:${playerChannel?.login ?? ''}:${playerVod?.id ?? ''}` : view}`,
    onBeforeMove: (direction) => {
      if (!isFullscreenPlayer || hasOpenModal) return false;
      return Boolean(playerControlsRef.current?.beforeSpatialMove(direction));
    },
    onBeforeActivate: () => {
      if (!isFullscreenPlayer || hasOpenModal) return false;
      return Boolean(playerControlsRef.current?.beforeSpatialActivate());
    },
    onBack: handleGlobalBack,
    onBumper: handleBumper,
    onToggleChat: () => playerControlsRef.current?.cycleChatMode(),
    onToggleMute: () => playerControlsRef.current?.toggleMute(),
    onTogglePlay: () => playerControlsRef.current?.togglePlay(),
    onVolumeStep: handleAdjustVolume,
    onOpenMenu: () => {
      if (hasOpenModal) return;
      if (isFullscreenPlayer) {
        playerControlsRef.current?.toggleOsd();
      } else {
        setView((prev) => (prev === 'settings' ? 'followed' : 'settings'));
      }
    },
    onShortcutX: handleFocusSidebar,
    onShortcutY: handleSelectPipShortcut,
  });

  const handleGamepadAction = useCallback(
    (action: GamepadAction) => {
      try {
        const testingControllerDiagram = view === 'settings' && isControllerSettingsActive;
        if (testingControllerDiagram) {
          return;
        }

        switch (action) {
          case 'ArrowUp':
          case 'ArrowDown':
          case 'ArrowLeft':
          case 'ArrowRight':
            spatialNav.moveFocus(action);
            break;
          case 'confirm':
            spatialNav.activateFocused();
            break;
          case 'back':
            handleGlobalBack();
            break;
          case 'actionX':
            handleFocusSidebar();
            break;
          case 'actionY':
            handleSelectPipShortcut();
            break;
          case 'bumperLeft':
            handleBumper(-1);
            break;
          case 'bumperRight':
            handleBumper(1);
            break;
          case 'menu':
            if (hasOpenModal) return;
            if (isFullscreenPlayer) {
              playerControlsRef.current?.toggleOsd();
            } else {
              setView((prev) => (prev === 'settings' ? 'followed' : 'settings'));
            }
            break;
          case 'playPause':
            if (hasOpenModal) return;
            if (isFullscreenPlayer) {
              playerControlsRef.current?.togglePlay();
            }
            break;
          case 'volumeUp':
            handleAdjustVolume(1);
            break;
          case 'volumeDown':
            handleAdjustVolume(-1);
            break;
          case 'toggleChatLayout':
            if (hasOpenModal) return;
            if (isFullscreenPlayer) {
              playerControlsRef.current?.toggleChatLayoutEdit();
            }
            break;
          case 'toggleQuality':
            if (hasOpenModal) return;
            if (isFullscreenPlayer) {
              playerControlsRef.current?.toggleQualityMenu();
            }
            break;
        }
      } catch (error: unknown) {
        logOperationError('gamepad.handleAction', error, { action });
      }
    },
    [
      view,
      isControllerSettingsActive,
      spatialNav,
      handleGlobalBack,
      handleFocusSidebar,
      handleSelectPipShortcut,
      handleBumper,
      handleAdjustVolume,
      hasOpenModal,
      isFullscreenPlayer,
    ]
  );

  // Cancel controller button capture if user leaves Settings or presses Escape
  useEffect(() => {
    if (view !== 'settings' && capturingBindingAction) {
      setCapturingBindingAction(null);
    }
  }, [view, capturingBindingAction]);

  useEffect(() => {
    if (!capturingBindingAction) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCapturingBindingAction(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingBindingAction]);

  const handleRawButtonCaptured = useCallback(
    (buttonIndex: number) => {
      if (isControllerWizardOpen) {
        wizardCaptureSeqRef.current += 1;
        setWizardCapturedEvent({
          buttonIndex,
          seq: wizardCaptureSeqRef.current,
        });
        return;
      }
      if (!capturingBindingAction) return;
      setGamepadBindings((prev) => assignGamepadBinding(prev, capturingBindingAction, buttonIndex));
      setCapturingBindingAction(null);
    },
    [isControllerWizardOpen, capturingBindingAction]
  );

  const handleGamepadConfirmHoldChange = useCallback((held: boolean) => {
    window.dispatchEvent(new CustomEvent(held ? 'couchcast:hold-start' : 'couchcast:hold-end'));
  }, []);

  const handleGamepadRightStickScroll = useCallback(
    (deltaY: number) => {
      if (view === 'settings' && isControllerSettingsActive) return;
      spatialNav.scrollActiveRegion(deltaY);
    },
    [view, isControllerSettingsActive, spatialNav]
  );

  // Full W3C Gamepad support (Xbox / DualSense / 8BitDo / Steam Deck)
  const {
    connectedGamepad,
    detectedGamepadProfile,
    liveInput: liveGamepadInput,
  } = useGamepadNav({
    bindings: gamepadBindings,
    captureRawButton: Boolean(capturingBindingAction) || isControllerWizardOpen,
    trackLiveInput: view === 'settings' && (isControllerSettingsActive || isControllerWizardOpen),
    onRawButtonCaptured: handleRawButtonCaptured,
    onAction: handleGamepadAction,
    onRightStickScroll: handleGamepadRightStickScroll,
    onConfirmHoldChange: handleGamepadConfirmHoldChange,
  });

  const effectiveAuthSession = useMemo<AuthSession>(() => {
    if (oauthSession?.mode === 'oauth') {
      return oauthSession;
    }
    if (signedInUser) {
      return {
        mode: 'local',
        login: signedInUser,
        displayName: signedInUser,
        userId: null,
        avatarUrl: null,
        scopes: [],
        canSendIrc: false,
      };
    }
    return {
      mode: 'anonymous',
      login: null,
      displayName: null,
      userId: null,
      avatarUrl: null,
      scopes: [],
      canSendIrc: false,
    };
  }, [oauthSession, signedInUser]);

  const handleOAuthSignInSuccess = useCallback(
    async (sessionToken: string | null, session?: AuthSession) => {
      if (sessionToken) {
        setOauthSessionToken(sessionToken);
      }
      if (session?.mode === 'oauth') {
        setOauthSession(session);
        if (session.login) {
          setSignedInUser(session.login);
        }
      } else {
        await refreshAuthSession(sessionToken);
      }
    },
    [refreshAuthSession]
  );

  const handleSignOut = useCallback(async () => {
    try {
      if (oauthSession?.mode === 'oauth') {
        const headers: Record<string, string> = {};
        if (oauthSessionToken) {
          headers.Authorization = `Bearer ${oauthSessionToken}`;
        }
        await fetch('/api/auth/logout', { method: 'POST', headers });
      }
    } catch (error: unknown) {
      logOperationError('auth.signOut', error);
    } finally {
      setOauthSessionToken(null);
      setOauthSession(null);
      setAccountFollowedChannels([]);
      setAccountFollowedLogins([]);
      setUnfollowedAccountLogins([]);
      setSignedInUser(null);
      try {
        window.localStorage.removeItem(LOCAL_STORAGE_KEYS.user);
        window.localStorage.removeItem(LOCAL_STORAGE_KEYS.authMode);
        window.localStorage.removeItem(LOCAL_STORAGE_KEYS.sessionToken);
      } catch {
        // ignore storage errors
      }
    }
  }, [oauthSession?.mode, oauthSessionToken]);

  const followedChannels = useMemo<StreamChannel[]>(() => {
    const merged = new Map<string, StreamChannel>();
    const unfollowedSet = new Set(unfollowedAccountLogins.map((item) => normalizeLogin(item)));

    for (const ch of accountFollowedChannels) {
      const clean = normalizeLogin(ch.login);
      if (!clean || unfollowedSet.has(clean)) continue;
      merged.set(clean, { ...ch, login: clean, isLive: true, isAccountFollow: true });
    }

    for (const rawLogin of followedLogins) {
      const login = normalizeLogin(rawLogin);
      if (!login || merged.has(login)) continue;
      const liveStatus = followedStatusMap[login];
      if (liveStatus) {
        merged.set(login, liveStatus);
        continue;
      }
      const liveMatch = directoryChannels.find((c) => normalizeLogin(c.login) === login);
      if (liveMatch) {
        merged.set(login, { ...liveMatch, isLive: true });
        continue;
      }
      const curated = CURATED_CHANNELS.find((c) => normalizeLogin(c.login) === login);
      merged.set(login, curated ?? createCustomChannel(login));
    }

    return Array.from(merged.values()).sort((a, b) => {
      const aLive = a.isLive !== false ? 1 : 0;
      const bLive = b.isLive !== false ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return b.viewers - a.viewers;
    });
  }, [
    accountFollowedChannels,
    followedLogins,
    unfollowedAccountLogins,
    followedStatusMap,
    directoryChannels,
  ]);
  followedChannelsRef.current = followedChannels;

  const sidebarChannels = useMemo(
    () =>
      partitionSidebarChannels({
        pinnedLogins,
        followedChannels,
        directoryChannels,
        followedStatusMap,
        showPinned: sidebarSettings.showPinned,
        hiddenLogins,
      }),
    [
      pinnedLogins,
      followedChannels,
      directoryChannels,
      followedStatusMap,
      sidebarSettings.showPinned,
      hiddenLogins,
    ]
  );

  // Listen for hold-A / hold-Enter channel inspection events dispatched by spatial/gamepad hooks
  useEffect(() => {
    const onChannelHold = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const login = target
        ?.closest<HTMLElement>('[data-channel-login]')
        ?.getAttribute('data-channel-login')
        ?.toLowerCase();
      if (!login) return;

      const found =
        followedChannels.find((c) => c.login === login) ??
        directoryChannels.find((c) => c.login === login) ??
        CURATED_CHANNELS.find((c) => c.login === login) ??
        createCustomChannel(login);
      setInspectedChannel(found);
    };

    window.addEventListener('couchcast:channel-hold', onChannelHold);
    return () => window.removeEventListener('couchcast:channel-hold', onChannelHold);
  }, [followedChannels, directoryChannels]);

  const handleOpenPinnedLiveChannel = useCallback(
    (ch: StreamChannel) => {
      setPinnedLiveAlert(null);
      setIsPinnedAlertFocused(false);
      setPinnedAlertBlurredAt(null);
      handleSelectChannel(ch);
    },
    [handleSelectChannel]
  );

  const handlePinnedAlertFocusChange = useCallback((focused: boolean) => {
    setIsPinnedAlertFocused(focused);
    if (focused) {
      setPinnedAlertBlurredAt(null);
    } else {
      setPinnedAlertBlurredAt(Date.now());
    }
  }, []);

  const hasPendingRestart = Boolean(updateStatus?.pendingRestartVersion);

  const pinnedLiveOverlay = (
    <PinnedLivePill
      alert={pinnedLiveAlert}
      hasTopBanner={hasPendingRestart && !isFullscreenPlayer}
      onFocusChange={handlePinnedAlertFocusChange}
      onOpenChannel={handleOpenPinnedLiveChannel}
    />
  );

  return (
    <>
      <div
        aria-hidden={isFullscreenPlayer || undefined}
        inert={isFullscreenPlayer ? true : undefined}
        className={`min-h-screen bg-[#0B0E14] text-[#F1F5F9] flex flex-col ${
          isFullscreenPlayer ? 'invisible pointer-events-none select-none' : ''
        }`}
      >
        {/* Persistent top chrome: update restart bar (when ready) stacked cleanly above 3-zone header */}
        <div className="sticky top-0 z-30" data-testid="app-sticky-chrome">
          <UpdateRestartBanner
            variant="sticky-bar"
            pendingVersion={updateStatus?.pendingRestartVersion ?? null}
            isRestarting={isRestartingForUpdate}
            onRestart={() => void handleRestartToUpdate()}
          />

        {/* Strict 3-Zone Top Navigation Bar: Brand | Browse, Followed, Search | Twitch Login Icon & Settings Icon */}
        <header className="bg-[#0B0E14]/92 backdrop-blur-md border-b border-white/8">
        <div className="max-w-[1640px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 sm:py-0 sm:h-18 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-4 gap-y-2 sm:gap-6">
          {/* Zone 1: Non-clickable Brand Wordmark & Version */}
          <div
            data-testid="nav-brand"
            className="inline-flex items-baseline gap-2 sm:gap-2.5 whitespace-nowrap shrink-0 select-none"
          >
            <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
              CouchCast
            </span>
            <span
              data-testid="nav-app-version"
              className="text-xs font-mono tabular-nums text-slate-400"
            >
              v{updateStatus?.currentVersion || '1.0.0'}
            </span>
          </div>

          {/* Zone 2: Middle Tabs (Followed, Browse, Search) + LB/RB Key Prompts */}
          <nav
            aria-label="Primary navigation"
            className="order-3 w-full sm:order-none sm:w-auto flex items-center justify-around sm:justify-center gap-2 sm:gap-3 pt-1.5 sm:pt-0 border-t border-white/8 sm:border-t-0 text-sm font-medium"
          >
            <span className="hidden sm:inline-flex items-center mr-1">
              <KeyPromptBadge
                action="bumperLeft"
                bindings={gamepadBindings}
                size="sm"
                testId="nav-key-prompt-lb"
              />
            </span>

            <button
              type="button"
              data-testid="nav-followed-tab"
              onClick={() => setView('followed')}
              aria-current={view === 'followed' ? 'page' : undefined}
              className={`tv-focusable relative px-3.5 py-1.5 rounded-lg border whitespace-nowrap shrink-0 transition-all duration-150 ${
                view === 'followed'
                  ? 'bg-[#7C5CFF]/22 border-[#7C5CFF]/70 text-white font-semibold shadow-[0_0_18px_rgba(124,92,255,0.30)]'
                  : 'bg-transparent border-transparent text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span>Followed</span>
              {view === 'followed' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2.5 -bottom-[1px] h-0.5 rounded-full bg-[#A78BFA] shadow-[0_0_8px_#7C5CFF]"
                />
              )}
            </button>

            <button
              type="button"
              data-testid="nav-browse-tab"
              onClick={() => setView('browse')}
              aria-current={view === 'browse' ? 'page' : undefined}
              className={`tv-focusable relative px-3.5 py-1.5 rounded-lg border whitespace-nowrap shrink-0 transition-all duration-150 ${
                view === 'browse'
                  ? 'bg-[#7C5CFF]/22 border-[#7C5CFF]/70 text-white font-semibold shadow-[0_0_18px_rgba(124,92,255,0.30)]'
                  : 'bg-transparent border-transparent text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span>Browse</span>
              {view === 'browse' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2.5 -bottom-[1px] h-0.5 rounded-full bg-[#A78BFA] shadow-[0_0_8px_#7C5CFF]"
                />
              )}
            </button>

            <button
              type="button"
              data-testid="nav-search-tab"
              onClick={() => setView('search')}
              aria-current={view === 'search' ? 'page' : undefined}
              aria-label="Search"
              className={`tv-focusable relative inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border whitespace-nowrap shrink-0 transition-all duration-150 ${
                view === 'search'
                  ? 'bg-[#7C5CFF]/22 border-[#7C5CFF]/70 text-white font-semibold shadow-[0_0_18px_rgba(124,92,255,0.30)]'
                  : 'bg-transparent border-transparent text-slate-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>Search</span>
              {view === 'search' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2.5 -bottom-[1px] h-0.5 rounded-full bg-[#A78BFA] shadow-[0_0_8px_#7C5CFF]"
                />
              )}
            </button>

            <span className="hidden sm:inline-flex items-center ml-1">
              <KeyPromptBadge
                action="bumperRight"
                bindings={gamepadBindings}
                size="sm"
                testId="nav-key-prompt-rb"
              />
            </span>
          </nav>

          {/* Zone 3: Right Utility Controls (Avatar when signed in, Log In button when signed out + Settings) */}
          <div className="flex items-center gap-2.5 shrink-0">
            {effectiveAuthSession.login ? (
              <button
                type="button"
                data-testid="nav-avatar-icon"
                onClick={() => setView('login')}
                aria-current={view === 'login' ? 'page' : undefined}
                aria-label={`Account profile (@${effectiveAuthSession.login})`}
                title={`Signed in: @${effectiveAuthSession.login}`}
                className={`tv-focusable inline-flex items-center justify-center w-10 h-10 rounded-full border shrink-0 overflow-hidden transition-all duration-150 ${
                  view === 'login'
                    ? 'border-[#7C5CFF] bg-[#7C5CFF]/25 text-white ring-2 ring-[#7C5CFF]/60 shadow-[0_0_18px_rgba(124,92,255,0.35)]'
                    : 'border-[#7C5CFF]/60 bg-[#7C5CFF]/15 text-white hover:bg-[#7C5CFF]/25'
                }`}
              >
                {effectiveAuthSession.avatarUrl ? (
                  <img
                    src={effectiveAuthSession.avatarUrl}
                    alt={`${effectiveAuthSession.displayName || effectiveAuthSession.login} avatar`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="w-full h-full bg-[#7C5CFF] text-white text-sm font-bold flex items-center justify-center uppercase">
                    {effectiveAuthSession.login.slice(0, 1)}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                data-testid="nav-login-btn"
                onClick={() => setView('login')}
                aria-current={view === 'login' ? 'page' : undefined}
                className={`tv-focusable px-3.5 py-2 rounded-lg text-sm font-semibold whitespace-nowrap shrink-0 border transition-all duration-150 ${
                  view === 'login'
                    ? 'bg-[#7C5CFF] border-[#A78BFA] text-white shadow-[0_0_18px_rgba(124,92,255,0.35)]'
                    : 'bg-white/10 hover:bg-white/16 border-white/12 text-white'
                }`}
              >
                Log In
              </button>
            )}

            <button
              type="button"
              data-testid="nav-settings-icon"
              onClick={() => setView('settings')}
              aria-current={view === 'settings' ? 'page' : undefined}
              aria-label="Settings"
              title="Settings"
              className={`tv-focusable relative inline-flex items-center justify-center w-10 h-10 rounded-lg border shrink-0 transition-all duration-150 ${
                view === 'settings'
                  ? 'bg-[#7C5CFF] border-[#A78BFA] text-white shadow-[0_0_18px_rgba(124,92,255,0.35)]'
                  : 'bg-white/6 border-white/12 text-slate-300 hover:bg-white/12 hover:text-white'
              }`}
            >
              <Settings className="w-5 h-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="nav-quit-app-btn"
              onClick={handleOpenQuitConfirm}
              aria-label="Quit CouchCast"
              title="Quit CouchCast"
              className="tv-focusable relative inline-flex items-center justify-center w-10 h-10 rounded-lg border border-white/12 bg-white/6 text-slate-300 hover:bg-rose-600/25 hover:border-rose-400/50 hover:text-rose-100 shrink-0 transition-all duration-150"
            >
              <Power className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        </header>
      </div>

        <div className="flex-1 flex flex-col lg:flex-row min-w-0 max-w-[1640px] w-full mx-auto">
          {sidebarSettings.showSidebar && (
            <ChannelSidebar
              pinnedChannels={sidebarChannels.pinned}
              followedLiveChannels={sidebarChannels.followedLive}
              suggestedChannels={sidebarChannels.suggestions}
              pinnedLogins={pinnedLogins}
              followedLogins={effectiveFollowedLogins}
              sidebarSettings={sidebarSettings}
              gamepadBindings={gamepadBindings}
              pinLimitNotice={pinLimitNotice}
              onToggleMinimize={() =>
                handleUpdateSidebarSettings({ minimized: !sidebarSettings.minimized })
              }
              onSelectChannel={handleSelectChannel}
              onInspectChannel={setInspectedChannel}
              onTogglePin={handleTogglePin}
              onToggleFollow={handleToggleFollow}
              onResizeWidth={handleResizeSidebar}
            />
          )}

          <div
            key={view}
            data-testid="active-view-stage"
            data-active-view={view}
            className="flex-1 min-w-0 cc-tab-switch-in"
          >
            {view === 'browse' && (
              <BrowseView
                channels={visibleDirectoryChannels}
                followedLogins={effectiveFollowedLogins}
                pinnedLogins={pinnedLogins}
                hiddenCount={hiddenLogins.length}
                pinLimitNotice={pinLimitNotice}
                videoPreview={{
                  ...videoPreview,
                  enabled: videoPreview.enabled && !playerChannel,
                }}
                onSelectChannel={handleSelectChannel}
                onInspectChannel={setInspectedChannel}
                onToggleFollow={handleToggleFollow}
                onTogglePin={handleTogglePin}
                onToggleHide={handleToggleHide}
                onUnhideAll={handleUnhideAllChannels}
              />
            )}

            {view === 'followed' && (
              <FollowingView
                followedChannels={followedChannels}
                pinnedLogins={pinnedLogins}
                pinLimitNotice={pinLimitNotice}
                videoPreview={{
                  ...videoPreview,
                  enabled: videoPreview.enabled && !playerChannel,
                }}
                isSyncing={isSyncingFollowed}
                isOAuthSynced={effectiveAuthSession.mode === 'oauth'}
                onRefreshFollowed={() => void refreshFollowedStatuses()}
                onSelectChannel={handleSelectChannel}
                onInspectChannel={setInspectedChannel}
                onUnfollow={handleUnfollow}
                onTogglePin={handleTogglePin}
                onGoBrowse={() => setView('browse')}
                onGoSearch={() => setView('search')}
              />
            )}

            {view === 'search' && (
              <SearchView
                directoryChannels={directoryChannels}
                followedChannels={followedChannels}
                followedLogins={effectiveFollowedLogins}
                pinnedLogins={pinnedLogins}
                pinLimitNotice={pinLimitNotice}
                videoPreview={{
                  ...videoPreview,
                  enabled: videoPreview.enabled && !playerChannel,
                }}
                onSelectChannel={handleSelectChannel}
                onInspectChannel={setInspectedChannel}
                onToggleFollow={handleToggleFollow}
                onTogglePin={handleTogglePin}
              />
            )}

            {view === 'login' && (
              <LoginView
                authSession={effectiveAuthSession}
                capabilities={authCapabilities}
                capabilitiesLoading={authCapabilitiesLoading}
                followedCount={followedChannels.length}
                onLocalSignIn={(username) => setSignedInUser(username)}
                onOAuthSignInSuccess={handleOAuthSignInSuccess}
                onSignOut={handleSignOut}
                onGoBrowse={() => setView('browse')}
              />
            )}

            {view === 'settings' && (
              <SettingsView
                quality={quality}
                chatSettings={chatSettings}
                videoPreview={videoPreview}
                sidebarSettings={sidebarSettings}
                gamepadBindings={gamepadBindings}
                connectedGamepad={connectedGamepad}
                detectedGamepadProfile={detectedGamepadProfile}
                liveGamepadInput={liveGamepadInput}
                capturingAction={capturingBindingAction}
                wizardCapturedEvent={wizardCapturedEvent}
                hiddenLogins={hiddenLogins}
                pinnedLogins={pinnedLogins}
                liveAlerts={liveAlerts}
                initialCategory={settingsInitialCategory}
                initialCategoryNonce={settingsNavNonce}
                updateStatus={updateStatus}
                isCheckingUpdates={isCheckingUpdates}
                isInstallingUpdate={isInstallingUpdate}
                isRestartingForUpdate={isRestartingForUpdate}
                updateActionError={updateActionError}
                onChangeQuality={setQuality}
                onUpdateChatSettings={handleUpdateChatSettings}
                onUpdateLiveAlerts={handleUpdateLiveAlerts}
                onWatchChannelLogin={handleOpenWatchByLogin}
                onUpdateVideoPreview={handleUpdateVideoPreview}
                onUpdateSidebarSettings={handleUpdateSidebarSettings}
                onUpdateGamepadBindings={setGamepadBindings}
                onSetCapturingAction={setCapturingBindingAction}
                onControllerPanelActiveChange={setIsControllerSettingsActive}
                onControllerMappingWizardChange={setIsControllerWizardOpen}
                onUnhideChannel={handleUnhideChannel}
                onUnhideAllChannels={handleUnhideAllChannels}
                onCheckForUpdates={handleCheckForUpdates}
                onInstallUpdate={handleInstallUpdate}
                onRestoreBuiltinUpdate={handleRestoreBuiltinUpdate}
                onRestartToUpdate={handleRestartToUpdate}
                onResetDefaults={handleResetDefaults}
                onDeleteAllSavedInfo={handleDeleteAllSavedInfo}
                onRequestQuitApp={handleOpenQuitConfirm}
                isReloadingEmotes={isReloadingEmotes}
                emoteReloadStatus={emoteReloadStatus}
                onForceReloadEmotes={handleForceReloadEmotes}
              />
            )}
          </div>
        </div>

        {/* Quiet minimal footer */}
        <footer className="border-t border-white/8 mt-12">
          <div className="max-w-[1640px] mx-auto px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
            <span>
              CouchCast · 10-Foot Living-Room Twitch Client
              {connectedGamepad ? ' · Controller Connected' : ''}
            </span>
            <span className="font-mono">
              D-Pad/Stick Move · Enter/A Select · Hold A Info · X Sidebar · Y Mini Player · LB/RB Tabs
            </span>
          </div>
        </footer>
      </div>

      {/* Persistent Animated Video Stage (animates seamlessly Fullscreen <-> Movable Bottom-Left PiP without reloading) */}
      {playerChannel && playerMode && (
        <PlayerView
          channel={playerChannel}
          vod={playerVod}
          mode={playerMode}
          hasOpenModal={hasOpenModal}
          isFollowed={isChannelFollowed(
            playerChannel,
            followedLogins,
            accountFollowedEntries,
            unfollowedAccountLogins
          )}
          signedInUser={effectiveAuthSession.login}
          oauthSessionToken={oauthSessionToken}
          canSendIrc={effectiveAuthSession.canSendIrc}
          quality={quality}
          chatSettings={chatSettings}
          pinnedChannels={sidebarChannels.pinned}
          followedLiveChannels={sidebarChannels.followedLive}
          suggestedChannels={sidebarChannels.suggestions}
          pinnedLogins={pinnedLogins}
          followedLogins={effectiveFollowedLogins}
          sidebarSettings={sidebarSettings}
          gamepadBindings={gamepadBindings}
          pinLimitNotice={pinLimitNotice}
          isMuted={playerMuted}
          volume={playerVolume}
          volumeShortcutNonce={volumeShortcutNonce}
          pipPosition={pipPosition}
          onMuteChange={setPlayerMuted}
          onVolumeChange={setPlayerVolume}
          onChangePipPosition={setPipPosition}
          onOpenNotificationSettings={handleOpenNotificationSettings}
          onSelectChannel={handleSelectChannel}
          onInspectChannel={setInspectedChannel}
          onTogglePin={handleTogglePin}
          onResizeSidebar={handleResizeSidebar}
          onUpdateSidebarSettings={handleUpdateSidebarSettings}
          onBack={handleLeavePlayerToPip}
          onExpandFromPip={handleExpandFromPip}
          onClosePip={handleClosePip}
          onToggleFollow={handleToggleFollow}
          onRequestUnfollow={setUnfollowTarget}
          onChangeQuality={setQuality}
          lowLatencyMode={lowLatencyMode}
          showVideoStats={showVideoStats}
          onChangeLowLatencyMode={setLowLatencyMode}
          onChangeShowVideoStats={setShowVideoStats}
          onUpdateChatSettings={handleUpdateChatSettings}
          isReloadingEmotes={isReloadingEmotes}
          emoteReloadStatus={emoteReloadStatus}
          onForceReloadEmotes={handleForceReloadEmotes}
          onOutgoingRaid={handleFollowRaid}
          onRegisterRemoteControls={handleRegisterPlayerControls}
        />
      )}

      {isFullscreenPlayer && (
        <UpdateRestartBanner
          variant="floating"
          pendingVersion={updateStatus?.pendingRestartVersion ?? null}
          isRestarting={isRestartingForUpdate}
          onRestart={() => void handleRestartToUpdate()}
        />
      )}

      {pinnedLiveOverlay}

      <ChannelInfoModal
        channel={inspectedChannel}
        isOpen={Boolean(inspectedChannel)}
        isFollowed={isChannelFollowed(
          inspectedChannel,
          followedLogins,
          accountFollowedEntries,
          unfollowedAccountLogins
        )}
        isPinned={Boolean(inspectedChannel && isLoginInList(pinnedLogins, inspectedChannel.login))}
        isHidden={Boolean(inspectedChannel && isLoginInList(hiddenLogins, inspectedChannel.login))}
        onClose={() => setInspectedChannel(null)}
        onWatchLive={handleSelectChannel}
        onWatchVod={handleWatchVod}
        onTogglePin={handleTogglePin}
        onToggleFollow={handleToggleFollow}
        onRequestUnfollow={setUnfollowTarget}
        onToggleHide={handleToggleHide}
      />

      <UnfollowHoldDialog
        channel={unfollowTarget}
        isOpen={Boolean(unfollowTarget)}
        onCancel={() => setUnfollowTarget(null)}
        onConfirmUnfollow={(login) => {
          handleUnfollow(login);
          setUnfollowTarget(null);
        }}
      />

      {showQuitConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quit CouchCast"
          data-testid="quit-app-confirm-dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isQuittingApp) {
              setShowQuitConfirm(false);
              setQuitWebNotice(null);
            }
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111620] border border-white/15 shadow-[0_24px_70px_rgba(0,0,0,0.85)] p-6 space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-300 flex items-center justify-center shrink-0">
                <Power className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="text-lg font-semibold text-white">Quit CouchCast?</h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Stops playback and completely closes CouchCast. Your background live alerts watcher stays active if enabled.
                </p>
              </div>
            </div>

            {quitWebNotice && (
              <p
                role="status"
                data-testid="quit-app-web-notice"
                className="rounded-lg bg-white/6 border border-white/10 px-3.5 py-2.5 text-xs text-slate-200"
              >
                {quitWebNotice}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                data-testid="quit-app-cancel-btn"
                disabled={isQuittingApp}
                onClick={() => {
                  setShowQuitConfirm(false);
                  setQuitWebNotice(null);
                }}
                className="tv-focusable px-4 py-2.5 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-sm font-medium text-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="quit-app-confirm-btn"
                data-tv-autofocus="true"
                disabled={isQuittingApp}
                onClick={() => void handleConfirmQuitApp()}
                className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white disabled:opacity-60"
              >
                <Power className="w-4 h-4" aria-hidden="true" />
                {isQuittingApp ? 'Closing...' : 'Quit App'}
              </button>
            </div>
          </div>
        </div>
      )}

      <UpdateSplashOverlay state={updateSplash} />
    </>
  );
}
