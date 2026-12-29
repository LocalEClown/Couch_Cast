const UPTIME_CLOCK_RE = /^\d{1,3}:\d{2}(:\d{2})?$/;
const MAX_CLOCK_SKEW_MS = 60_000;

export function parseStreamStartedAtMs(startedAt: string | null | undefined): number | null {
  if (typeof startedAt !== 'string') return null;
  const trimmed = startedAt.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function formatElapsedUptime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function resolveStreamUptimeLabel(
  channel: { startedAt?: string | null; uptime?: string | null },
  nowMs = Date.now()
): string | null {
  const startMs = parseStreamStartedAtMs(channel.startedAt);
  if (startMs !== null) {
    const diffMs = nowMs - startMs;
    if (diffMs >= -MAX_CLOCK_SKEW_MS) {
      return formatElapsedUptime(Math.max(0, Math.floor(diffMs / 1000)));
    }
  }

  const rawUptime = typeof channel.uptime === 'string' ? channel.uptime.trim() : '';
  if (UPTIME_CLOCK_RE.test(rawUptime)) {
    return rawUptime;
  }

  return null;
}
