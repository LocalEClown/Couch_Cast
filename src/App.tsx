import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Settings, User } from 'lucide-react';
import { CURATED_CHANNELS, createCustomChannel } from './data/channels';
import type {
  AppUpdateStatus,
  AppView,
  AuthCapabilities,
  AuthSession,
  ChatOverlaySettings,
  PinnedLiveAlert,
  SidebarSettings,
  StreamChannel,
  VideoPreviewSettings,
  VideoQuality,
} from './types/twitch';
import { useGamepadNav, type GamepadAction } from './hooks/useGamepadNav';
import { useSpatialNavigation } from './hooks/useSpatialNavigation';
import { cycleTabOrder } from './utils/spatialNav';
import { logOperationError } from './utils/errorLogger';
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
  togglePinnedLogin,
} from './utils/localAccountStorage';
import { BrowseView } from './components/BrowseView';
import { ChannelSidebar } from './components/ChannelSidebar';
import { FollowingView } from './components/FollowingView';
import { MiniPlayerPip } from './components/MiniPlayerPip';
import { PinnedLivePill } from './components/PinnedLivePill';
import { PlayerView, type PlayerRemoteControls } from './components/PlayerView';
import { LoginView } from './components/LoginView';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { UpdateRestartBanner } from './components/UpdateRestartBanner';

const BROWSE_TABS: readonly AppView[] = ['browse', 'followed', 'search', 'login', 'settings'];

export default function App() {
  const [initialSnapshot] = useState(() => loadLocalAccountSnapshot());

  const [view, setView] = useState<AppView>(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('autostart') === '1') return 'watch';
      }
    } catch (error: unknown) {
      logOperationError('routing.parseInitialQuery', error);
    }
    return 'browse';
  });

  const [returnView, setReturnView] = useState<'browse' | 'followed' | 'search'>('browse');
  const [directoryChannels, setDirectoryChannels] = useState<StreamChannel[]>(CURATED_CHANNELS);
  const [activeChannel, setActiveChannel] = useState<StreamChannel>(CURATED_CHANNELS[0]);
  const [pipChannel, setPipChannel] = useState<StreamChannel | null>(null);
  const [playerMuted, setPlayerMuted] = useState(false);
  const [playerVolume, setPlayerVolume] = useState(80);
  const playerControlsRef = useRef<PlayerRemoteControls | null>(null);
  const pinNoticeTimerRef = useRef<number | null>(null);

  const [followedLogins, setFollowedLogins] = useState<string[]>(initialSnapshot.followedLogins);
  const [pinnedLogins, setPinnedLogins] = useState<string[]>(initialSnapshot.pinnedLogins);
  const [pinLimitNotice, setPinLimitNotice] = useState<string | null>(null);
  const [followedStatusMap, setFollowedStatusMap] = useState<Record<string, StreamChannel>>({});
  const [accountFollowedChannels, setAccountFollowedChannels] = useState<StreamChannel[]>([]);
  const [isSyncingFollowed, setIsSyncingFollowed] = useState(false);

  const [chatSettings, setChatSettings] = useState<ChatOverlaySettings>(initialSnapshot.chatSettings);
  const [quality, setQuality] = useState<VideoQuality>(initialSnapshot.quality);
  const [videoPreview, setVideoPreview] = useState<VideoPreviewSettings>(initialSnapshot.videoPreview);
  const [sidebarSettings, setSidebarSettings] = useState<SidebarSettings>(
    initialSnapshot.sidebarSettings
  );
  const [signedInUser, setSignedInUser] = useState<string | null>(initialSnapshot.user);

  // Server-backed OAuth state (opaque session token restored from persistent storage)
  const [oauthSessionToken, setOauthSessionToken] = useState<string | null>(
    initialSnapshot.sessionToken || null
  );
  const [oauthSession, setOauthSession] = useState<AuthSession | null>(null);
  const [authCapabilities, setAuthCapabilities] = useState<AuthCapabilities>(() => ({
    hasServerClientId: false,
    redirectUri:
      typeof window !== 'undefined'
        ? `${window.location.origin}/auth/twitch/callback`
        : 'http://localhost:3000/auth/twitch/callback',
  }));

  // Silent in-app GitHub Releases updater state
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [isRestartingForUpdate, setIsRestartingForUpdate] = useState(false);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const silentUpdateAttemptedRef = useRef(false);

  // Pinned stream goes-live slide-in pill state (5s min + hold while selected)
  const [pinnedLiveAlert, setPinnedLiveAlert] = useState<PinnedLiveAlert | null>(null);
  const [pinnedAlertQueue, setPinnedAlertQueue] = useState<StreamChannel[]>([]);
  const [isPinnedAlertFocused, setIsPinnedAlertFocused] = useState(false);
  const [pinnedAlertBlurredAt, setPinnedAlertBlurredAt] = useState<number | null>(null);
  const pinnedPrevLiveRef = useRef<Record<string, boolean>>({});
  const pinnedInitLoginsRef = useRef<string[]>([]);
  const activeWatchLoginRef = useRef<string | null>(null);
  activeWatchLoginRef.current = view === 'watch' ? activeChannel.login : null;

  const showPinLimitAlert = useCallback((message: string) => {
    setPinLimitNotice(message);
    if (pinNoticeTimerRef.current !== null) {
      window.clearTimeout(pinNoticeTimerRef.current);
    }
    pinNoticeTimerRef.current = window.setTimeout(() => {
      setPinLimitNotice(null);
      pinNoticeTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (pinNoticeTimerRef.current !== null) {
        window.clearTimeout(pinNoticeTimerRef.current);
      }
    };
  }, []);

  const refreshAuthSession = useCallback(
    async (explicitToken?: string | null) => {
      try {
        const headers: Record<string, string> = {};
        const tokenToUse = explicitToken !== undefined ? explicitToken : oauthSessionToken;
        if (tokenToUse) {
          headers.Authorization = `Bearer ${tokenToUse}`;
        }
        const res = await fetch('/api/auth/session', { headers, cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          capabilities?: AuthCapabilities;
          authenticated?: boolean;
          session?: AuthSession;
        };
        if (data.capabilities) {
          setAuthCapabilities(data.capabilities);
        }
        if (data.authenticated && data.session?.mode === 'oauth') {
          setOauthSession(data.session);
          if (data.session.login) {
            setSignedInUser(data.session.login);
          }
        } else {
          setOauthSession(null);
        }
      } catch (error: unknown) {
        logOperationError('auth.refreshSession', error);
      }
    },
    [oauthSessionToken]
  );

  useEffect(() => {
    void refreshAuthSession(initialSnapshot.sessionToken || null);
  }, [refreshAuthSession, initialSnapshot.sessionToken]);

  // Load real currently-live Twitch streams for instant 1080p60 HLS playback and refresh every 60s
  useEffect(() => {
    let cancelled = false;
    let initialLoad = true;

    const loadDirectory = async () => {
      try {
        const res = await fetch('/api/twitch/live');
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching live Twitch directory`);
        }
        const data = (await res.json()) as { channels?: StreamChannel[] };
        if (cancelled || !Array.isArray(data.channels) || data.channels.length === 0) return;
        setDirectoryChannels(data.channels);
        if (initialLoad) {
          initialLoad = false;
          setActiveChannel((prev) =>
            prev.id === CURATED_CHANNELS[0].id ? data.channels![0] : prev
          );
        }
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('twitch.fetchLiveDirectory', error);
        }
      }
    };

    void loadDirectory();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDirectory();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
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
            const data = (await res.json()) as { channels?: StreamChannel[] };
            if (!Array.isArray(data.channels)) return;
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
            const data = (await res.json()) as { channels?: StreamChannel[] };
            if (Array.isArray(data.channels)) {
              setAccountFollowedChannels(data.channels);
            }
          })()
        );
      } else {
        setAccountFollowedChannels([]);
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
        const initial = (await res.json()) as AppUpdateStatus;
        if (cancelled) return;
        setUpdateStatus(initial);

        if (
          !silentUpdateAttemptedRef.current &&
          initial.runtimeMode === 'electron' &&
          initial.githubRepo &&
          !initial.pendingRestartVersion
        ) {
          silentUpdateAttemptedRef.current = true;
          const checkRes = await fetch('/api/updates/check', { method: 'POST' });
          if (!checkRes.ok || cancelled) return;
          const checked = (await checkRes.json()) as AppUpdateStatus;
          if (cancelled) return;
          setUpdateStatus(checked);

          if (checked.updateAvailable && !checked.requiresNativeUpdate && checked.canSelfPatch) {
            const installRes = await fetch('/api/updates/install', { method: 'POST' });
            if (!installRes.ok || cancelled) return;
            const installed = (await installRes.json()) as AppUpdateStatus;
            if (!cancelled) {
              setUpdateStatus(installed);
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

  const handleSaveUpdateRepo = useCallback(async (repo: string) => {
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ githubRepo: repo }),
      });
      const data = (await res.json()) as AppUpdateStatus & { error?: string; status?: AppUpdateStatus };
      if (!res.ok) {
        if (data.status) setUpdateStatus(data.status);
        setUpdateActionError(data.error || 'Unable to save repository setting.');
        return;
      }
      setUpdateStatus(data);
    } catch (error: unknown) {
      logOperationError('updates.saveRepo', error);
      setUpdateActionError('Unable to reach local update service.');
    }
  }, []);

  const handleCheckForUpdates = useCallback(async (repoOverride?: string) => {
    setIsCheckingUpdates(true);
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          repoOverride !== undefined ? { githubRepo: repoOverride } : {}
        ),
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

  const handleInstallUpdate = useCallback(async () => {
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
    } catch (error: unknown) {
      logOperationError('updates.install', error);
      setUpdateActionError('Failed to download update bundle.');
    } finally {
      setIsInstallingUpdate(false);
    }
  }, []);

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
    setIsRestartingForUpdate(true);
    setUpdateActionError(null);
    try {
      const res = await fetch('/api/updates/restart', { method: 'POST' });
      const data = (await res.json()) as { restarting?: boolean };
      if (!data.restarting) {
        // Web mode fallback: reload SPA cleanly
        window.location.reload();
      }
    } catch (error: unknown) {
      logOperationError('updates.restart', error);
      setIsRestartingForUpdate(false);
    }
  }, []);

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

  // Persist user preferences, chat overlay customization, and account session to storage
  useEffect(() => {
    saveLocalAccountSnapshot({
      user: signedInUser || oauthSession?.login || null,
      authMode: oauthSession?.mode === 'oauth' ? 'oauth' : signedInUser ? 'local' : 'anonymous',
      sessionToken: oauthSessionToken,
      followedLogins,
      pinnedLogins,
      chatSettings,
      quality,
      videoPreview,
      sidebarSettings,
    });
  }, [
    signedInUser,
    oauthSession?.mode,
    oauthSession?.login,
    oauthSessionToken,
    followedLogins,
    pinnedLogins,
    chatSettings,
    quality,
    videoPreview,
    sidebarSettings,
  ]);

  const handleSelectChannel = useCallback(
    (channel: StreamChannel) => {
      if (view === 'followed' || view === 'browse' || view === 'search') {
        setReturnView(view);
      }
      setPipChannel(null);
      setActiveChannel(channel);
      setView('watch');
    },
    [view]
  );

  const handleLeavePlayerToPip = useCallback(() => {
    setPipChannel(activeChannel);
    setView(returnView);
  }, [activeChannel, returnView]);

  const handleToggleFollow = useCallback((channel: StreamChannel) => {
    setFollowedLogins((prev) =>
      prev.includes(channel.login)
        ? prev.filter((item) => item !== channel.login)
        : [...prev, channel.login]
    );
  }, []);

  const handleUnfollow = useCallback((login: string) => {
    setFollowedLogins((prev) => prev.filter((item) => item !== login));
  }, []);

  const handleTogglePin = useCallback(
    (login: string) => {
      const result = togglePinnedLogin(pinnedLogins, login);
      if (result.limitReached) {
        showPinLimitAlert('You can pin up to 3 channels. Unpin one first.');
        return;
      }
      setPinLimitNotice(null);
      setPinnedLogins(result.pinned);
    },
    [pinnedLogins, showPinLimitAlert]
  );

  const handleUpdateChatSettings = useCallback((patch: Partial<ChatOverlaySettings>) => {
    setChatSettings((prev) => ({ ...prev, ...patch }));
  }, []);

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
    setVideoPreview(defaults.videoPreview);
    setSidebarSettings(defaults.sidebarSettings);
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

    const defaults = getDefaultLocalSnapshot();
    setPipChannel(null);
    setOauthSessionToken(null);
    setOauthSession(null);
    setAccountFollowedChannels([]);
    setSignedInUser(null);
    setFollowedLogins(defaults.followedLogins);
    setPinnedLogins(defaults.pinnedLogins);
    setChatSettings(defaults.chatSettings);
    setQuality(defaults.quality);
    setVideoPreview(defaults.videoPreview);
    setSidebarSettings(defaults.sidebarSettings);
    setPinLimitNotice(null);
  }, [oauthSession?.mode, oauthSessionToken]);

  const handleRegisterPlayerControls = useCallback((controls: PlayerRemoteControls | null) => {
    playerControlsRef.current = controls;
  }, []);

  const handleBumper = useCallback(
    (delta: -1 | 1) => {
      if (view === 'watch') {
        if (directoryChannels.length <= 1) return;
        const currentIdx = directoryChannels.findIndex((c) => c.login === activeChannel.login);
        const startIdx = currentIdx >= 0 ? currentIdx : 0;
        const nextIdx = (startIdx + delta + directoryChannels.length) % directoryChannels.length;
        setActiveChannel(directoryChannels[nextIdx]);
        return;
      }
      const nextTab = cycleTabOrder(BROWSE_TABS, view, delta);
      setView(nextTab);
    },
    [view, directoryChannels, activeChannel.login]
  );

  const handleGlobalBack = useCallback(() => {
    if (view === 'watch') {
      if (playerControlsRef.current) {
        playerControlsRef.current.handleBack();
      } else {
        setView(returnView);
      }
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    const inHeader = Boolean(activeEl?.closest('header'));
    if (!inHeader) {
      const currentTabBtn = document.querySelector<HTMLElement>('header [aria-current="page"]');
      if (currentTabBtn) {
        currentTabBtn.focus({ preventScroll: true });
        currentTabBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
    }

    if (view !== 'browse') {
      setView('browse');
    }
  }, [view, returnView]);

  const spatialNav = useSpatialNavigation({
    activeViewKey: `${view}:${activeChannel.login}`,
    onBeforeMove: (direction) => {
      if (view !== 'watch') return false;
      return Boolean(playerControlsRef.current?.beforeSpatialMove(direction));
    },
    onBeforeActivate: () => {
      if (view !== 'watch') return false;
      return Boolean(playerControlsRef.current?.beforeSpatialActivate());
    },
    onBack: handleGlobalBack,
    onBumper: handleBumper,
    onToggleChat: () => playerControlsRef.current?.cycleChatMode(),
    onToggleMute: () => playerControlsRef.current?.toggleMute(),
    onTogglePlay: () => playerControlsRef.current?.togglePlay(),
    onOpenMenu: () => {
      if (view === 'watch') {
        playerControlsRef.current?.toggleOsd();
      } else {
        setView((prev) => (prev === 'settings' ? 'browse' : 'settings'));
      }
    },
  });

  const handleGamepadAction = useCallback(
    (action: GamepadAction) => {
      try {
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
            if (view === 'watch') {
              playerControlsRef.current?.toggleMute();
            }
            break;
          case 'actionY':
            if (view === 'watch') {
              playerControlsRef.current?.cycleChatMode();
            } else {
              setPipChannel(null);
              setView('watch');
            }
            break;
          case 'bumperLeft':
            handleBumper(-1);
            break;
          case 'bumperRight':
            handleBumper(1);
            break;
          case 'menu':
            if (view === 'watch') {
              playerControlsRef.current?.toggleOsd();
            } else {
              setView((prev) => (prev === 'settings' ? 'browse' : 'settings'));
            }
            break;
        }
      } catch (error: unknown) {
        logOperationError('gamepad.handleAction', error, { action });
      }
    },
    [spatialNav, handleGlobalBack, handleBumper, view]
  );

  // Full W3C Gamepad support (Xbox / DualSense / 8BitDo / Steam Deck)
  const { connectedGamepad } = useGamepadNav({
    onAction: handleGamepadAction,
    onRightStickScroll: spatialNav.scrollActiveRegion,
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

    for (const ch of accountFollowedChannels) {
      merged.set(ch.login, { ...ch, isLive: true, isAccountFollow: true });
    }

    for (const login of followedLogins) {
      if (merged.has(login)) continue;
      const liveStatus = followedStatusMap[login];
      if (liveStatus) {
        merged.set(login, liveStatus);
        continue;
      }
      const liveMatch = directoryChannels.find((c) => c.login === login);
      if (liveMatch) {
        merged.set(login, { ...liveMatch, isLive: true });
        continue;
      }
      const curated = CURATED_CHANNELS.find((c) => c.login === login);
      merged.set(login, curated ?? createCustomChannel(login));
    }

    return Array.from(merged.values()).sort((a, b) => {
      const aLive = a.isLive !== false ? 1 : 0;
      const bLive = b.isLive !== false ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return b.viewers - a.viewers;
    });
  }, [accountFollowedChannels, followedLogins, followedStatusMap, directoryChannels]);

  const sidebarChannels = useMemo(
    () =>
      partitionSidebarChannels({
        pinnedLogins,
        followedChannels,
        directoryChannels,
        followedStatusMap,
        showPinned: sidebarSettings.showPinned,
      }),
    [pinnedLogins, followedChannels, directoryChannels, followedStatusMap, sidebarSettings.showPinned]
  );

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
      hasTopBanner={hasPendingRestart && view !== 'watch'}
      onFocusChange={handlePinnedAlertFocusChange}
      onOpenChannel={handleOpenPinnedLiveChannel}
    />
  );

  if (view === 'watch') {
    return (
      <>
        <PlayerView
          channel={activeChannel}
          isFollowed={followedLogins.includes(activeChannel.login)}
          signedInUser={effectiveAuthSession.login}
          oauthSessionToken={oauthSessionToken}
          canSendIrc={effectiveAuthSession.canSendIrc}
          quality={quality}
          chatSettings={chatSettings}
          pinnedChannels={sidebarChannels.pinned}
          followedLiveChannels={sidebarChannels.followedLive}
          suggestedChannels={sidebarChannels.suggestions}
          pinnedLogins={pinnedLogins}
          followedLogins={followedLogins}
          sidebarSettings={sidebarSettings}
          pinLimitNotice={pinLimitNotice}
          isMuted={playerMuted}
          volume={playerVolume}
          onMuteChange={setPlayerMuted}
          onVolumeChange={setPlayerVolume}
          onSelectChannel={handleSelectChannel}
          onTogglePin={handleTogglePin}
          onResizeSidebar={handleResizeSidebar}
          onBack={handleLeavePlayerToPip}
          onToggleFollow={handleToggleFollow}
          onChangeQuality={setQuality}
          onUpdateChatSettings={handleUpdateChatSettings}
          onRegisterRemoteControls={handleRegisterPlayerControls}
        />
        <UpdateRestartBanner
          variant="floating"
          pendingVersion={updateStatus?.pendingRestartVersion ?? null}
          isRestarting={isRestartingForUpdate}
          onRestart={() => void handleRestartToUpdate()}
        />
        {pinnedLiveOverlay}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0E14] text-[#F1F5F9] flex flex-col">
      {/* Persistent top chrome: update restart bar (when ready) stacked cleanly above 3-zone header */}
      <div className="sticky top-0 z-30">
        <UpdateRestartBanner
          variant="sticky-bar"
          pendingVersion={updateStatus?.pendingRestartVersion ?? null}
          isRestarting={isRestartingForUpdate}
          onRestart={() => void handleRestartToUpdate()}
        />

        {/* Strict 3-Zone Top Navigation Bar: Brand | Browse, Followed, Search | Twitch Login Icon & Settings Icon */}
        <header className="bg-[#0B0E14]/92 backdrop-blur-md border-b border-white/8">
        <div className="max-w-[1640px] mx-auto px-6 lg:px-8 h-18 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setView('browse')}
            className="tv-focusable font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 rounded-md px-1"
          >
            CouchCast
          </button>

          {/* Zone 2: Middle Tabs (Browse, Followed, Search) */}
          <nav aria-label="Primary navigation" className="flex items-center gap-8 text-sm font-medium">
            <button
              type="button"
              onClick={() => setView('browse')}
              aria-current={view === 'browse' ? 'page' : undefined}
              className={`tv-focusable py-1 border-b-2 whitespace-nowrap shrink-0 ${
                view === 'browse'
                  ? 'border-[#7C5CFF] text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Browse
            </button>

            <button
              type="button"
              onClick={() => setView('followed')}
              aria-current={view === 'followed' ? 'page' : undefined}
              className={`tv-focusable py-1 border-b-2 whitespace-nowrap shrink-0 ${
                view === 'followed'
                  ? 'border-[#7C5CFF] text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Followed
            </button>

            <button
              type="button"
              data-testid="nav-search-tab"
              onClick={() => setView('search')}
              aria-current={view === 'search' ? 'page' : undefined}
              aria-label="Search"
              className={`tv-focusable inline-flex items-center gap-1.5 py-1 border-b-2 whitespace-nowrap shrink-0 ${
                view === 'search'
                  ? 'border-[#7C5CFF] text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              Search
            </button>
          </nav>

          {/* Zone 3: Right Utility Controls (Log In Button + Blank/Active Avatar Icon + Settings Icon) */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              data-testid="nav-login-btn"
              onClick={() => setView('login')}
              aria-current={view === 'login' ? 'page' : undefined}
              className={`tv-focusable px-3.5 py-2 rounded-lg text-sm font-semibold whitespace-nowrap shrink-0 max-w-[150px] truncate border ${
                view === 'login'
                  ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
                  : 'bg-white/10 hover:bg-white/16 border-white/12 text-white'
              }`}
            >
              {effectiveAuthSession.login ? `@${effectiveAuthSession.login}` : 'Log In'}
            </button>

            <button
              type="button"
              data-testid="nav-avatar-icon"
              onClick={() => setView('login')}
              aria-label={
                effectiveAuthSession.login
                  ? `Account profile (@${effectiveAuthSession.login})`
                  : 'User avatar (not logged in)'
              }
              title={
                effectiveAuthSession.login
                  ? `Signed in: @${effectiveAuthSession.login}`
                  : 'Not logged in'
              }
              className={`tv-focusable inline-flex items-center justify-center w-10 h-10 rounded-full border shrink-0 overflow-hidden ${
                view === 'login'
                  ? 'border-[#7C5CFF] bg-[#7C5CFF]/20 text-white'
                  : effectiveAuthSession.login
                    ? 'border-[#7C5CFF]/60 bg-[#7C5CFF]/15 text-white hover:bg-[#7C5CFF]/25'
                    : 'border-white/12 bg-white/5 text-slate-200 hover:bg-white/12 hover:text-white'
              }`}
            >
              {effectiveAuthSession.avatarUrl ? (
                <img
                  src={effectiveAuthSession.avatarUrl}
                  alt={`${effectiveAuthSession.displayName || effectiveAuthSession.login} avatar`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : effectiveAuthSession.login ? (
                <span className="w-full h-full bg-[#7C5CFF] text-white text-sm font-bold flex items-center justify-center uppercase">
                  {effectiveAuthSession.login.slice(0, 1)}
                </span>
              ) : (
                <User className="w-5 h-5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              data-testid="nav-settings-icon"
              onClick={() => setView('settings')}
              aria-current={view === 'settings' ? 'page' : undefined}
              aria-label="Settings"
              title="Settings"
              className={`tv-focusable inline-flex items-center justify-center w-10 h-10 rounded-lg border shrink-0 ${
                view === 'settings'
                  ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
                  : 'bg-white/6 border-white/12 text-slate-300 hover:bg-white/12 hover:text-white'
              }`}
            >
              <Settings className="w-5 h-5" aria-hidden="true" />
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
            followedLogins={followedLogins}
            sidebarSettings={sidebarSettings}
            pinLimitNotice={pinLimitNotice}
            onSelectChannel={handleSelectChannel}
            onTogglePin={handleTogglePin}
            onToggleFollow={handleToggleFollow}
            onResizeWidth={handleResizeSidebar}
          />
        )}

        <div className="flex-1 min-w-0">
          {view === 'browse' && (
            <BrowseView
              channels={directoryChannels}
              followedLogins={followedLogins}
              pinnedLogins={pinnedLogins}
              pinLimitNotice={pinLimitNotice}
              videoPreview={videoPreview}
              onSelectChannel={handleSelectChannel}
              onToggleFollow={handleToggleFollow}
              onTogglePin={handleTogglePin}
            />
          )}

          {view === 'followed' && (
            <FollowingView
              followedChannels={followedChannels}
              pinnedLogins={pinnedLogins}
              pinLimitNotice={pinLimitNotice}
              videoPreview={videoPreview}
              isSyncing={isSyncingFollowed}
              isOAuthSynced={effectiveAuthSession.mode === 'oauth'}
              onRefreshFollowed={() => void refreshFollowedStatuses()}
              onSelectChannel={handleSelectChannel}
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
              followedLogins={followedLogins}
              pinnedLogins={pinnedLogins}
              pinLimitNotice={pinLimitNotice}
              videoPreview={videoPreview}
              onSelectChannel={handleSelectChannel}
              onToggleFollow={handleToggleFollow}
              onTogglePin={handleTogglePin}
            />
          )}

          {view === 'login' && (
            <LoginView
              authSession={effectiveAuthSession}
              capabilities={authCapabilities}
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
              updateStatus={updateStatus}
              isCheckingUpdates={isCheckingUpdates}
              isInstallingUpdate={isInstallingUpdate}
              isRestartingForUpdate={isRestartingForUpdate}
              updateActionError={updateActionError}
              onChangeQuality={setQuality}
              onUpdateChatSettings={handleUpdateChatSettings}
              onUpdateVideoPreview={handleUpdateVideoPreview}
              onUpdateSidebarSettings={handleUpdateSidebarSettings}
              onSaveUpdateRepo={handleSaveUpdateRepo}
              onCheckForUpdates={handleCheckForUpdates}
              onInstallUpdate={handleInstallUpdate}
              onRestoreBuiltinUpdate={handleRestoreBuiltinUpdate}
              onRestartToUpdate={handleRestartToUpdate}
              onResetDefaults={handleResetDefaults}
              onDeleteAllSavedInfo={handleDeleteAllSavedInfo}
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
            Remote / Controller: D-Pad or Stick to Move · Enter/A Select · Back/B Return · LB/RB or PgUp/PgDn Tabs &amp; Channels
          </span>
        </div>
      </footer>

      {pipChannel && (
        <MiniPlayerPip
          channel={pipChannel}
          quality={quality}
          isMuted={playerMuted}
          volume={playerVolume}
          onMuteChange={setPlayerMuted}
          onExpand={handleSelectChannel}
          onClose={() => setPipChannel(null)}
        />
      )}

      {pinnedLiveOverlay}
    </div>
  );
}
