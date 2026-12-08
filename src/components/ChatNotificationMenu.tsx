import { useEffect, useState } from 'react';
import {
  AtSign,
  BarChart3,
  Check,
  Coins,
  Flame,
  Gem,
  Gift,
  Megaphone,
  MessageSquareReply,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatNotificationSettings,
  ChatNotificationType,
  ChatTopEvent,
} from '../types/twitch';
import {
  CHAT_NOTIFICATION_DESCRIPTORS,
  formatNotificationDurationLabel,
  getNotificationRule,
  stepNotificationDuration,
  updateNotificationRule,
} from '../utils/chatNotifications';

export interface NotificationMenuTarget {
  event: ChatTopEvent | null;
  message?: ChatMessage | null;
}

interface ChatNotificationMenuProps {
  target: NotificationMenuTarget | null;
  notificationSettings: ChatNotificationSettings | undefined;
  channelDisplayName: string;
  canSendIrc: boolean;
  rightOffsetCss?: string | null;
  onClose: () => void;
  onDismissTopEvent?: (id: string) => void;
  onRefreshChannelEvents?: () => Promise<unknown>;
  onReplyInChat: (draftPrefix: string) => void;
  onUpdateNotificationSettings: (next: ChatNotificationSettings) => void;
  onOpenNotificationSettings?: () => void;
}

function resolveMenuEventType(
  event: ChatTopEvent | null,
  message?: ChatMessage | null
): ChatNotificationType {
  if (event && event.kind !== 'layout') {
    return event.kind;
  }
  if (message?.isMention) return 'mention';
  switch (message?.kind) {
    case 'poll':
      return 'poll';
    case 'prediction':
      return 'prediction';
    case 'gift-sub':
      return 'gift-sub';
    case 'sub':
      return 'sub';
    case 'cheer':
      return 'cheer';
    case 'hype-train':
      return 'hype-train';
    case 'raid':
      return 'raid';
    case 'announcement':
      return 'announcement';
    default:
      return 'pinned';
  }
}

function getTypeAccent(kind: ChatNotificationType) {
  switch (kind) {
    case 'mention':
      return { color: 'text-red-300', badgeBg: 'bg-red-500/15 border-red-400/35', Icon: AtSign };
    case 'poll':
      return { color: 'text-sky-300', badgeBg: 'bg-sky-500/15 border-sky-400/35', Icon: BarChart3 };
    case 'prediction':
      return {
        color: 'text-amber-300',
        badgeBg: 'bg-amber-500/15 border-amber-400/35',
        Icon: Coins,
      };
    case 'gift-sub':
      return {
        color: 'text-fuchsia-300',
        badgeBg: 'bg-fuchsia-500/15 border-fuchsia-400/35',
        Icon: Gift,
      };
    case 'sub':
      return {
        color: 'text-violet-300',
        badgeBg: 'bg-violet-500/15 border-violet-400/35',
        Icon: Star,
      };
    case 'cheer':
      return { color: 'text-amber-300', badgeBg: 'bg-amber-500/15 border-amber-400/35', Icon: Gem };
    case 'hype-train':
      return { color: 'text-amber-300', badgeBg: 'bg-amber-500/15 border-amber-400/35', Icon: Flame };
    case 'announcement':
      return {
        color: 'text-[#C4B5FD]',
        badgeBg: 'bg-[#7C5CFF]/20 border-[#7C5CFF]/40',
        Icon: Megaphone,
      };
    case 'pinned':
      return { color: 'text-[#C4B5FD]', badgeBg: 'bg-[#7C5CFF]/20 border-[#7C5CFF]/40', Icon: Pin };
    default:
      return {
        color: 'text-emerald-300',
        badgeBg: 'bg-emerald-500/15 border-emerald-400/35',
        Icon: Sparkles,
      };
  }
}

export function ChatNotificationMenu({
  target,
  notificationSettings,
  channelDisplayName,
  canSendIrc,
  rightOffsetCss,
  onClose,
  onDismissTopEvent,
  onRefreshChannelEvents,
  onReplyInChat,
  onUpdateNotificationSettings,
  onOpenNotificationSettings,
}: ChatNotificationMenuProps) {
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const eventId = target?.event?.id ?? target?.message?.eventId ?? target?.message?.id ?? null;

  useEffect(() => {
    setSelectedChoiceId(null);
  }, [eventId]);

  if (!target || (!target.event && !target.message)) return null;

  const { event, message } = target;
  const eventType = resolveMenuEventType(event, message);
  const descriptor =
    CHAT_NOTIFICATION_DESCRIPTORS.find((d) => d.type === eventType) ?? CHAT_NOTIFICATION_DESCRIPTORS[0];
  const rule = getNotificationRule(notificationSettings, eventType);
  const accent = getTypeAccent(eventType);
  const EventIcon = accent.Icon;

  const title = event?.title || message?.systemText || message?.rawText || descriptor.label;
  const subtitle = event?.subtitle || message?.eventSubtitle || null;
  const fullBody = event?.rawMessageText || message?.rawText || null;
  const senderHandle = event?.senderUsername || event?.senderLogin || message?.username || null;
  const senderLogin = event?.senderLogin || message?.login || null;
  const choices = event?.pollChoices ?? message?.pollChoices ?? null;
  const isPollOrPrediction = eventType === 'poll' || eventType === 'prediction';
  const statusText = event?.eventStatus || message?.eventStatus || null;

  const totalVotes = choices
    ? choices.reduce((sum, c) => sum + Math.max(0, c.votes || c.points || 0), 0)
    : 0;

  const selectedChoice = choices?.find((c) => c.id === selectedChoiceId) ?? null;

  const handleRefresh = async () => {
    if (!onRefreshChannelEvents || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshChannelEvents();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div
      data-testid="chat-notification-menu-backdrop"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-start justify-end p-4 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${descriptor.label} interactive menu`}
        data-testid="chat-notification-menu"
        data-event-type={eventType}
        data-tv-scope="true"
        onClick={(e) => e.stopPropagation()}
        style={rightOffsetCss ? { marginRight: rightOffsetCss } : undefined}
        className="w-full max-w-[420px] max-h-[calc(100vh-3rem)] flex flex-col rounded-xl bg-[#111620] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-start justify-between gap-3 bg-[#0D111A]">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold uppercase tracking-wider ${accent.badgeBg} ${accent.color}`}
              >
                <EventIcon className="w-3.5 h-3.5" aria-hidden="true" />
                {event?.badgeText || descriptor.label}
              </span>
              {statusText && (
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-300">
                  · {statusText}
                </span>
              )}
            </div>
            <h2 className="text-base font-semibold text-white leading-snug break-words">{title}</h2>
            {subtitle && (
              <p className="text-xs text-slate-300 leading-relaxed break-words">{subtitle}</p>
            )}
          </div>

          <button
            type="button"
            data-testid="notification-menu-close-btn"
            data-tv-autofocus={!choices || choices.length === 0 ? 'true' : undefined}
            onClick={onClose}
            aria-label="Close notification menu"
            className="tv-focusable p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Interactive Content */}
        <div className="flex-1 min-h-0 overflow-y-auto tv-scroll px-5 py-4 space-y-4">
          {/* Full Uncropped Message (for mentions, pinned comments, subs, cheers) */}
          {fullBody && !isPollOrPrediction && (
            <div className="rounded-lg bg-[#0B0E14] border border-white/10 px-3.5 py-3 space-y-1.5">
              {senderHandle && (
                <div className="text-xs font-semibold text-[#C4B5FD]">@{senderHandle}</div>
              )}
              <p
                data-testid="notification-menu-full-body"
                className="text-sm text-slate-100 leading-relaxed break-words"
              >
                {fullBody}
              </p>
            </div>
          )}

          {/* Interactive Poll / Prediction Choices */}
          {choices && choices.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  {eventType === 'prediction'
                    ? 'Outcomes · Select an outcome to highlight or cheer'
                    : 'Poll Options · Select an option to highlight or react'}
                </span>
                {onRefreshChannelEvents && (
                  <button
                    type="button"
                    data-testid="notification-menu-refresh-btn"
                    onClick={() => void handleRefresh()}
                    className="tv-focusable inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/12 text-[11px] font-medium text-slate-200"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    Refresh
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {choices.map((choice, idx) => {
                  const metric = Math.max(0, choice.votes || choice.points || 0);
                  const pct = totalVotes > 0 ? Math.round((metric / totalVotes) * 100) : 0;
                  const isPicked = selectedChoiceId === choice.id;
                  const barColor =
                    eventType === 'prediction'
                      ? choice.color === 'PINK' || idx % 2 === 1
                        ? 'bg-pink-500'
                        : 'bg-sky-400'
                      : 'bg-[#7C5CFF]';
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      data-testid={`notification-menu-choice-${idx}`}
                      data-tv-autofocus={idx === 0 ? 'true' : undefined}
                      onClick={() => setSelectedChoiceId((curr) => (curr === choice.id ? null : choice.id))}
                      aria-pressed={isPicked}
                      className={`tv-focusable w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                        isPicked
                          ? 'bg-[#7C5CFF]/20 border-[#7C5CFF] text-white'
                          : 'bg-[#0B0E14] hover:bg-white/[0.05] border-white/10 text-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium">
                        <span className="flex items-center gap-1.5 min-w-0">
                          {isPicked && (
                            <Check className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">{choice.title}</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-300 shrink-0">
                          {pct}% · {metric.toLocaleString()}{' '}
                          {eventType === 'prediction' ? 'pts' : 'votes'}
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${barColor}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedChoice && (
                <div className="pt-1 flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="notification-menu-react-choice-btn"
                    onClick={() => {
                      onReplyInChat(
                        eventType === 'prediction'
                          ? `Rooting for "${selectedChoice.title}"! `
                          : `My vote: "${selectedChoice.title}" `
                      );
                      onClose();
                    }}
                    className="tv-focusable flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white"
                  >
                    <MessageSquareReply className="w-3.5 h-3.5" aria-hidden="true" />
                    Mention &ldquo;{selectedChoice.title}&rdquo; in Chat
                  </button>
                </div>
              )}

              {!canSendIrc && (
                <p className="text-[11px] text-slate-400">
                  Live Twitch votes &amp; channel point wagers are finalized on twitch.tv/{channelDisplayName.toLowerCase()}. You can track live tallies or comment in chat here.
                </p>
              )}
            </div>
          )}

          {/* Direct Reply Action */}
          {(senderLogin || senderHandle) && !isPollOrPrediction && (
            <button
              type="button"
              data-testid="notification-menu-reply-btn"
              onClick={() => {
                onReplyInChat(`@${senderLogin || senderHandle} `);
                onClose();
              }}
              className="tv-focusable w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white"
            >
              <MessageSquareReply className="w-4 h-4" aria-hidden="true" />
              Reply to @{senderHandle || senderLogin} in Chat
            </button>
          )}

          {/* Per-Type Notification Controls */}
          <div className="pt-3 border-t border-white/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">
                {descriptor.label} Alert Settings
              </span>
              {onOpenNotificationSettings && (
                <button
                  type="button"
                  data-testid="notification-menu-open-settings-btn"
                  onClick={() => {
                    onClose();
                    onOpenNotificationSettings();
                  }}
                  className="tv-focusable inline-flex items-center gap-1 text-[11px] font-medium text-[#C4B5FD] hover:text-white rounded px-1.5 py-0.5"
                >
                  <Settings className="w-3 h-3" aria-hidden="true" />
                  All Settings
                </button>
              )}
            </div>

            <div className="rounded-lg bg-[#0B0E14] border border-white/10 divide-y divide-white/8">
              <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-200">Show on Top of Chat</span>
                <button
                  type="button"
                  data-testid="notification-menu-toggle-top-btn"
                  onClick={() =>
                    onUpdateNotificationSettings(
                      updateNotificationRule(notificationSettings, eventType, {
                        showTopBanner: !rule.showTopBanner,
                      })
                    )
                  }
                  className={`tv-focusable px-2.5 py-1 rounded-md text-xs font-semibold ${
                    rule.showTopBanner
                      ? 'bg-[#7C5CFF] text-white'
                      : 'bg-white/8 text-slate-300 hover:text-white'
                  }`}
                >
                  {rule.showTopBanner ? 'On' : 'Off'}
                </button>
              </div>

              <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-200">Top Alert Duration</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="notification-menu-duration-dec-btn"
                    aria-label="Decrease top notification duration"
                    onClick={() =>
                      onUpdateNotificationSettings(
                        updateNotificationRule(notificationSettings, eventType, {
                          durationSeconds: stepNotificationDuration(rule.durationSeconds, -1),
                        })
                      )
                    }
                    className="tv-focusable p-1 rounded bg-white/8 hover:bg-white/15 text-slate-200"
                  >
                    <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span
                    data-testid="notification-menu-duration-value"
                    className="font-mono tabular-nums text-xs text-slate-100 min-w-[74px] text-center"
                  >
                    {formatNotificationDurationLabel(rule.durationSeconds)}
                  </span>
                  <button
                    type="button"
                    data-testid="notification-menu-duration-inc-btn"
                    aria-label="Increase top notification duration"
                    onClick={() =>
                      onUpdateNotificationSettings(
                        updateNotificationRule(notificationSettings, eventType, {
                          durationSeconds: stepNotificationDuration(rule.durationSeconds, 1),
                        })
                      )
                    }
                    className="tv-focusable p-1 rounded bg-white/8 hover:bg-white/15 text-slate-200"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-200">Show Inside Chat Feed</span>
                <button
                  type="button"
                  data-testid="notification-menu-toggle-inchat-btn"
                  onClick={() =>
                    onUpdateNotificationSettings(
                      updateNotificationRule(notificationSettings, eventType, {
                        showInChat: !rule.showInChat,
                      })
                    )
                  }
                  className={`tv-focusable px-2.5 py-1 rounded-md text-xs font-semibold ${
                    rule.showInChat
                      ? 'bg-[#7C5CFF] text-white'
                      : 'bg-white/8 text-slate-300 hover:text-white'
                  }`}
                >
                  {rule.showInChat ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#0D111A] flex items-center justify-between gap-2">
          {event && onDismissTopEvent ? (
            <button
              type="button"
              data-testid="notification-menu-dismiss-alert-btn"
              onClick={() => {
                onDismissTopEvent(event.id);
                onClose();
              }}
              className="tv-focusable px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-slate-200"
            >
              Dismiss Top Alert
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onClose}
            className="tv-focusable px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
