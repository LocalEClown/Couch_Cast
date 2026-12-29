export type AppView = 'browse' | 'followed' | 'search' | 'login' | 'settings' | 'watch';

export interface SidebarSettings {
  showSidebar: boolean;
  minimized?: boolean;
  showPinned: boolean;
  showSuggestions: boolean;
  widthPx: number;
}

export type VideoQuality = '1080p60' | '1080p30' | '720p60' | '480p' | '360p' | 'auto';

export type PreviewQuality = '360p' | '480p';

export interface VideoPreviewSettings {
  enabled: boolean;
  quality: PreviewQuality;
}

export type ChatLayoutMode = 'overlay' | 'docked' | 'fullscreen-docked' | 'hidden';

export type ChatFontSize = 'large' | 'standard' | 'compact';

export type EmoteProvider = 'bttv' | '7tv' | 'ffz';

export interface BttvEmote {
  id: string;
  code: string;
  imageType: 'png' | 'gif' | 'webp';
  animated?: boolean;
  provider: EmoteProvider;
  source: 'bttv-global' | 'bttv-channel';
  channelName?: string;
  author?: string;
  url: string;
  previewUrl?: string;
  fallbackUrls?: string[];
  /** Built-in visual glyph fallback if CDN is blocked or offline */
  fallbackColor: string;
  fallbackLabel: string;
}

export interface StreamChannel {
  id: string;
  login: string;
  displayName: string;
  title: string;
  category: string;
  tags?: string[];
  viewers: number;
  resolution: VideoQuality;
  fps: number;
  bitrateKbps: number;
  thumbnail: string;
  avatarUrl?: string;
  uptime: string;
  startedAt?: string;
  accentColor: string;
  isFeatured?: boolean;
  isLiveDirectory?: boolean;
  isLive?: boolean;
  isAccountFollow?: boolean;
  bttvCount: number;
  sampleChat: Array<{
    user: string;
    color: string;
    badges?: string[];
    text: string;
  }>;
}

export interface ChannelDetailedInfo {
  login: string;
  displayName: string;
  description?: string;
  followersCount?: number;
  avatarUrl?: string;
  bannerUrl?: string;
  isLive?: boolean;
  viewers?: number;
  streamTitle?: string;
  category?: string;
  vods?: ChannelVod[];
}

export interface AuthCapabilities {
  hasServerClientId: boolean;
  redirectUri: string;
}

export interface AuthSession {
  mode: 'anonymous' | 'local' | 'oauth';
  login: string | null;
  displayName: string | null;
  userId: string | null;
  avatarUrl: string | null;
  scopes: string[];
  canSendIrc: boolean;
}

export interface DevicePairingState {
  status: 'idle' | 'requesting' | 'pending' | 'authorized' | 'expired' | 'denied' | 'error';
  flowId: string | null;
  userCode: string | null;
  verificationUri: string | null;
  verificationUriComplete: string | null;
  qrDataUrl: string | null;
  expiresAt: number | null;
  intervalSec: number;
  errorMessage: string | null;
}

export type ChatToken =
  | { type: 'text'; value: string }
  | { type: 'bttv'; emote: BttvEmote }
  | {
      type: 'twitch-emote';
      id: string;
      code: string;
      url: string;
      previewUrl?: string;
      channelName?: string;
    };

export type ChatMessageKind =
  | 'normal'
  | 'highlighted'
  | 'gigantified'
  | 'animated'
  | 'cheer'
  | 'sub'
  | 'gift-sub'
  | 'raid'
  | 'announcement'
  | 'hype-train'
  | 'pinned-paid'
  | 'poll'
  | 'prediction';

export interface ChatMessageReply {
  login: string;
  username: string;
  messageBody: string;
}

export interface ChatPollChoice {
  id: string;
  title: string;
  votes: number;
  points?: number;
  color?: 'BLUE' | 'PINK';
}

export interface ChatMessage {
  id: string;
  username: string;
  login?: string;
  color: string;
  badges: string[];
  badgeVersions?: Array<{ setId: string; version: string }>;
  rawText: string;
  twitchEmotesTag?: string;
  tokens: ChatToken[];
  timestamp: string;
  source: 'irc' | 'local' | 'system';
  kind?: ChatMessageKind;
  systemText?: string;
  bits?: number;
  highlightLabel?: string;
  announcementColor?: string;
  isGigantified?: boolean;
  isFirstMessage?: boolean;
  isSelf?: boolean;
  isMention?: boolean;
  isDirectReply?: boolean;
  replyTo?: ChatMessageReply;
  eventId?: string;
  pollChoices?: ChatPollChoice[];
  eventSubtitle?: string;
  eventStatus?: string;
}

export type ChatNotificationType =
  | 'mention'
  | 'poll'
  | 'prediction'
  | 'gift-sub'
  | 'sub'
  | 'cheer'
  | 'hype-train'
  | 'raid'
  | 'announcement'
  | 'pinned';

export interface ChatNotificationRule {
  showTopBanner: boolean;
  durationSeconds: number;
  showInChat: boolean;
}

export interface ChatNotificationSettings {
  rules: Record<ChatNotificationType, ChatNotificationRule>;
}

export interface ChatOverlaySettings {
  mode: ChatLayoutMode;
  opacity: number; // 20 - 95
  fontSize: ChatFontSize;
  showTimestamps: boolean;
  enableBttvGlobal: boolean;
  enableBttvChannel: boolean;
  widthPercent: number; // 18 - 65
  overlayXPercent?: number | null;
  overlayYPercent?: number | null;
  overlayHeightPercent?: number | null;
  streamOffsetPercent?: number; // -35 to +35 horizontal stream shift
  chatDelaySeconds?: number; // 0 to 30s chat delay to sync with video latency
  notifications?: ChatNotificationSettings;
}

export interface FlatpakManifestFile {
  filename: string;
  path: string;
  language: 'yaml' | 'xml' | 'bash' | 'ini';
  description: string;
  content: string;
}

export interface ChannelVod {
  id: string;
  title: string;
  lengthSeconds: number;
  duration?: string;
  viewCount: number;
  publishedAt: string;
  thumbnailUrl: string;
  gameName: string;
}

export interface AppUpdateStatus {
  currentVersion: string;
  nativeVersion: string;
  runtimeMode: 'electron' | 'web';
  canSelfPatch: boolean;
  patchSource: 'builtin' | 'local-override';
  activeOverrideVersion: string | null;
  pendingRestartVersion: string | null;
  previousVersion: string | null;
  githubRepo: string;
  envDefaultRepo: string;
  lastCheckedAt: string | null;
  updateAvailable: boolean;
  updateSource?: 'release' | 'repository' | null;
  latestVersion: string | null;
  latestReleaseName: string | null;
  latestCommitSha?: string | null;
  latestCommitDate?: string | null;
  latestCommitUrl?: string | null;
  remoteWorkflowStatus?: 'queued' | 'in_progress' | 'completed' | null;
  remoteWorkflowConclusion?: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  bundleSizeBytes: number | null;
  requiresNativeUpdate: boolean;
  minNativeVersion: string | null;
  errorMessage: string | null;
}

export interface PinnedLiveAlert {
  channel: StreamChannel;
  triggeredAt: number;
}

export type ChatTopEventKind = 'layout' | ChatNotificationType;

export interface ChatTopEvent {
  id: string;
  kind: ChatTopEventKind;
  title: string;
  subtitle?: string;
  accentColor?: string;
  progressPercent?: number;
  pollChoices?: ChatPollChoice[];
  badgeText?: string;
  senderLogin?: string;
  senderUsername?: string;
  rawMessageText?: string;
  eventStatus?: string;
  totalPoolPoints?: number;
  createdAt: number;
  expiresAt?: number;
  source?: 'irc' | 'channel-api' | 'ui';
}

export interface LiveAlertsSettings {
  enabled: boolean;
  mutedLogins: string[];
  doNotDisturb: boolean;
  pauseDuringFullscreenGame: boolean;
  notificationDurationSec: number; // 0 = stay until dismissed
}

export interface BuildSlateAlertRecord {
  id: string;
  source: 'couchcast';
  type: 'stream-live';
  login: string;
  displayName: string;
  title: string;
  gameName: string;
  viewerCount: number;
  avatarPath: string | null;
  startedAt: string;
  createdAt: string;
  durationMs: number;
  actionUri: string;
  launchCommand: string;
  suppressed: boolean;
  suppressedReason: string | null;
  isTest: boolean;
  read: boolean;
}

export interface LiveWatcherHealthStatus {
  supported: boolean;
  unsupportedReason: string | null;
  runtimeMode: 'electron' | 'web';
  serviceInstalled: boolean;
  serviceActive: boolean;
  serviceEnabled: boolean;
  serviceStateText: string;
  watcherScriptPath: string;
  configFilePath: string;
  statusFilePath: string;
  alertsFeedPath: string;
  launcherPath: string;
  runtimeBinary: string | null;
  pid: number | null;
  lastCheckedAt: string | null;
  lastAlertAt: string | null;
  watchedLogins: string[];
  currentlyLiveLogins: string[];
  pausedReason: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  recentAlerts: BuildSlateAlertRecord[];
}


