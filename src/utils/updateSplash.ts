export type UpdateSplashPhase = 'downloading' | 'applying' | 'complete';

export interface UpdateSplashState {
  phase: UpdateSplashPhase;
  fromVersion: string;
  toVersion: string;
}

const SESSION_STORAGE_KEY = 'couchcast.updateSplash.complete';
const VERSION_RE = /^[0-9A-Za-z._-]{1,32}$/;

export function sanitizeSplashVersion(raw: string | null | undefined, fallback = '1.0.0'): string {
  const cleaned = (raw ?? '').trim().replace(/^v/i, '');
  if (!cleaned || !VERSION_RE.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

export function buildUpdatedQueryString(fromVersion: string, toVersion: string): string {
  const from = sanitizeSplashVersion(fromVersion);
  const to = sanitizeSplashVersion(toVersion, from);
  const params = new URLSearchParams();
  params.set('updatedFrom', from);
  params.set('updatedTo', to);
  return `?${params.toString()}`;
}

export function persistCompletedUpdateSplash(fromVersion: string, toVersion: string): void {
  if (typeof window === 'undefined') return;
  try {
    const payload = JSON.stringify({
      fromVersion: sanitizeSplashVersion(fromVersion),
      toVersion: sanitizeSplashVersion(toVersion, fromVersion),
      at: Date.now(),
    });
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, payload);
  } catch {
    // ignore storage failures
  }
}

/**
 * Consumes a completed update splash handoff from either URL query params (Electron hot-swap)
 * or sessionStorage (web reload) and strips the transient query params cleanly.
 */
export function consumeCompletedUpdateSplash(): UpdateSplashState | null {
  if (typeof window === 'undefined') return null;

  try {
    const url = new URL(window.location.href);
    const qTo = url.searchParams.get('updatedTo');
    const qFrom = url.searchParams.get('updatedFrom');
    if (qTo) {
      const toVersion = sanitizeSplashVersion(qTo);
      const fromVersion = sanitizeSplashVersion(qFrom, toVersion);
      url.searchParams.delete('updatedTo');
      url.searchParams.delete('updatedFrom');
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl || '/');
      try {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      return {
        phase: 'complete',
        fromVersion,
        toVersion,
      };
    }
  } catch {
    // ignore URL parse errors
  }

  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    const parsed = JSON.parse(raw) as {
      fromVersion?: string;
      toVersion?: string;
      at?: number;
    };
    if (!parsed || typeof parsed.toVersion !== 'string') return null;
    if (typeof parsed.at === 'number' && Date.now() - parsed.at > 60_000) {
      return null;
    }
    const toVersion = sanitizeSplashVersion(parsed.toVersion);
    const fromVersion = sanitizeSplashVersion(parsed.fromVersion, toVersion);
    return {
      phase: 'complete',
      fromVersion,
      toVersion,
    };
  } catch {
    return null;
  }
}
