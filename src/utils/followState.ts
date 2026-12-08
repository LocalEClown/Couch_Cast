import type { StreamChannel } from '../types/twitch';

export function normalizeLogin(login: string | null | undefined): string {
  return typeof login === 'string' ? login.trim().toLowerCase() : '';
}

export function isLoginInList(
  list: ReadonlyArray<string> | null | undefined,
  login: string | null | undefined
): boolean {
  const clean = normalizeLogin(login);
  if (!clean || !Array.isArray(list)) return false;
  return list.some((item) => normalizeLogin(item) === clean);
}

/**
 * Merges locally followed logins with live/account Twitch OAuth follows,
 * deduplicating case-insensitively and honoring any session unfollows.
 */
export function mergeFollowedLogins(
  followedLogins: ReadonlyArray<string>,
  accountFollowedChannels?: ReadonlyArray<Pick<StreamChannel, 'login'>>,
  unfollowedAccountLogins?: ReadonlyArray<string>
): string[] {
  const unfollowedSet = new Set(
    (unfollowedAccountLogins ?? []).map((item) => normalizeLogin(item)).filter(Boolean)
  );
  const seen = new Set<string>();
  const result: string[] = [];

  const pushLogin = (raw: string | null | undefined, ignoreUnfollowedCheck = false) => {
    const clean = normalizeLogin(raw);
    if (!clean || seen.has(clean)) return;
    if (!ignoreUnfollowedCheck && unfollowedSet.has(clean)) return;
    seen.add(clean);
    result.push(clean);
  };

  for (const ch of accountFollowedChannels ?? []) {
    pushLogin(ch.login, false);
  }
  for (const login of followedLogins) {
    pushLogin(login, true);
  }

  return result;
}

/**
 * Returns true if the given channel is followed either locally or through the synced Twitch account,
 * matching logins case-insensitively and respecting session unfollows.
 */
export function isChannelFollowed(
  channel: Pick<StreamChannel, 'login' | 'isAccountFollow'> | null | undefined,
  followedLogins: ReadonlyArray<string>,
  accountFollowedChannels?: ReadonlyArray<Pick<StreamChannel, 'login'>>,
  unfollowedAccountLogins?: ReadonlyArray<string>
): boolean {
  if (!channel) return false;
  const clean = normalizeLogin(channel.login);
  if (!clean) return false;

  if (isLoginInList(followedLogins, clean)) {
    return true;
  }

  if (isLoginInList(unfollowedAccountLogins, clean)) {
    return false;
  }

  if (channel.isAccountFollow) {
    return true;
  }

  return Boolean(
    accountFollowedChannels?.some((item) => normalizeLogin(item.login) === clean)
  );
}
