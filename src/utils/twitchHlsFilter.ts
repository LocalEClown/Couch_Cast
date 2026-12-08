/**
 * Pure HLS playlist filtering utilities for stripping Twitch preroll /
 * "Preparing your stream" / stitched commercial slate segments whenever live
 * stream segments are present in a variant playlist.
 */

const AD_DATERANGE_RE =
  /(?:twitch-stitched-ad|stitched-ad|X-TV-TWITCH-AD|CLASS="[^"]*ad[^"]*"|SCTE35-OUT)/i;

const AD_EXTINF_TITLE_RE =
  /(?:amazon|stitched-ad|twitch-stitched-ad|commercial|preroll|midroll|preparing)/i;

const AD_SEGMENT_URL_RE = /(?:stitched-ad|twitch-stitched-ad|\/ad\/|commercial_break)/i;

export function playlistHasStitchedAd(playlistText: string): boolean {
  if (!playlistText) return false;
  return (
    AD_DATERANGE_RE.test(playlistText) ||
    /#EXTINF:[^,\n]*,(?:[^\n]*(?:Amazon|stitched-ad|commercial|preroll))/i.test(playlistText)
  );
}

/**
 * Strips stitched ad / preroll slate segments from a Twitch HLS media variant
 * playlist while preserving all live segments.
 *
 * Safety invariant: if removing ad segments would leave zero media segments
 * (e.g., an ad-only transition window before live segments arrive), returns the
 * original playlist untouched so HLS.js never stalls on an empty manifest.
 */
export function stripTwitchAdSlateSegments(playlistText: string): string {
  if (!playlistText || !playlistText.includes('#EXTM3U')) {
    return playlistText;
  }

  if (!playlistHasStitchedAd(playlistText)) {
    return playlistText;
  }

  const lines = playlistText.split(/\r?\n/);
  const output: string[] = [];

  let inAdDateRange = false;
  let keptLiveSegments = 0;
  let droppedAdSegments = 0;
  let needDiscontinuity = false;

  // Buffer per-segment metadata tags (e.g., #EXT-X-PROGRAM-DATE-TIME, #EXTINF)
  // until we see the segment URI line so we can keep or drop the segment atomically.
  let pendingSegmentTags: string[] = [];
  let pendingSegmentIsAd = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === '') {
      continue;
    }

    if (trimmed.startsWith('#EXT-X-DATERANGE:')) {
      if (AD_DATERANGE_RE.test(trimmed)) {
        inAdDateRange = true;
        // Skip ad daterange marker
        continue;
      }
      // Non-ad daterange (e.g. twitch-stream-source)
      output.push(line);
      continue;
    }

    if (trimmed.startsWith('#EXT-X-SCTE35-OUT')) {
      inAdDateRange = true;
      continue;
    }

    if (trimmed.startsWith('#EXT-X-SCTE35-IN')) {
      inAdDateRange = false;
      continue;
    }

    if (trimmed.startsWith('#EXT-X-TWITCH-PREFETCH:')) {
      if (inAdDateRange || AD_SEGMENT_URL_RE.test(trimmed)) {
        continue;
      }
      output.push(line);
      continue;
    }

    if (trimmed.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      pendingSegmentTags.push(line);
      continue;
    }

    if (trimmed.startsWith('#EXTINF:')) {
      const commaIdx = trimmed.indexOf(',');
      const title = commaIdx >= 0 ? trimmed.slice(commaIdx + 1).trim() : '';

      if (title.toLowerCase() === 'live') {
        inAdDateRange = false;
        pendingSegmentIsAd = false;
      } else if (AD_EXTINF_TITLE_RE.test(title)) {
        pendingSegmentIsAd = true;
      } else {
        pendingSegmentIsAd = inAdDateRange;
      }

      pendingSegmentTags.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // Other playlist header/control tags (version, targetduration, media-sequence, discontinuity, etc.)
      if (trimmed === '#EXT-X-DISCONTINUITY' && (inAdDateRange || droppedAdSegments > 0)) {
        // Avoid stacked discontinuities; we'll emit one cleanly when live resumes
        needDiscontinuity = keptLiveSegments > 0;
        continue;
      }
      output.push(line);
      continue;
    }

    // Non-comment line = segment URI
    const isAdSegment = pendingSegmentIsAd || inAdDateRange || AD_SEGMENT_URL_RE.test(trimmed);
    if (isAdSegment) {
      droppedAdSegments++;
      if (keptLiveSegments > 0) {
        needDiscontinuity = true;
      }
    } else {
      if (needDiscontinuity && keptLiveSegments > 0) {
        output.push('#EXT-X-DISCONTINUITY');
        needDiscontinuity = false;
      }
      for (const tag of pendingSegmentTags) {
        output.push(tag);
      }
      output.push(line);
      keptLiveSegments++;
    }

    pendingSegmentTags = [];
    pendingSegmentIsAd = false;
  }

  if (droppedAdSegments === 0 || keptLiveSegments === 0) {
    return playlistText;
  }

  return `${output.join('\n')}\n`;
}

/**
 * Optimizes a live Twitch HLS variant playlist for true low-latency playback
 * (matching Twitch's browser player ~2-3s glass-to-glass latency):
 *
 * 1. Normalizes `#EXT-X-TARGETDURATION` to match the actual max `#EXTINF`
 *    segment duration (typically 2s instead of Twitch's inflated 6s header),
 *    so HLS.js refreshes the variant playlist every ~1-2s instead of every 6s.
 * 2. Promotes the first `#EXT-X-TWITCH-PREFETCH:` segment into a standard live
 *    `#EXTINF` media segment with an extrapolated `#EXT-X-PROGRAM-DATE-TIME`.
 *    Twitch's first prefetch segment is already mostly encoded (~0.5s remaining)
 *    and becomes the exact next `#EXT-X-MEDIA-SEQUENCE` segment on the following
 *    refresh, cutting ~2-3s off live latency without stalling MSE decoding.
 *
 * Safety invariants:
 * - Never lowers `#EXT-X-TARGETDURATION` below `Math.ceil(maxExtinfDuration)` (RFC 8216).
 * - Skips optimization if the playlist contains stitched ad markers or has no live segments.
 * - Never promotes duplicate or ad segment URLs.
 */
export function optimizeTwitchLowLatencyPlaylist(playlistText: string): string {
  if (!playlistText || !playlistText.includes('#EXTM3U')) {
    return playlistText;
  }

  if (playlistHasStitchedAd(playlistText)) {
    return playlistText;
  }

  const lines = playlistText.split(/\r?\n/);
  let maxExtinfDuration = 0;
  let lastExtinfDuration = 2.0;
  let lastProgramDateTimeMs: number | null = null;
  let hasLiveSegments = false;
  const existingSegmentUrls = new Set<string>();
  const prefetchUrls: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#EXTINF:')) {
      const match = /^#EXTINF:([0-9]+(?:\.[0-9]+)?)/i.exec(trimmed);
      if (match) {
        const dur = Number.parseFloat(match[1]);
        if (Number.isFinite(dur) && dur > 0) {
          lastExtinfDuration = dur;
          if (dur > maxExtinfDuration) {
            maxExtinfDuration = dur;
          }
        }
      }
      continue;
    }

    if (trimmed.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      const iso = trimmed.slice('#EXT-X-PROGRAM-DATE-TIME:'.length).trim();
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed)) {
        lastProgramDateTimeMs = parsed;
      }
      continue;
    }

    if (trimmed.startsWith('#EXT-X-TWITCH-PREFETCH:')) {
      const url = trimmed.slice('#EXT-X-TWITCH-PREFETCH:'.length).trim();
      if (url.startsWith('https://') && !AD_SEGMENT_URL_RE.test(url)) {
        prefetchUrls.push(url);
      }
      continue;
    }

    if (!trimmed.startsWith('#')) {
      hasLiveSegments = true;
      existingSegmentUrls.add(trimmed);
    }
  }

  if (!hasLiveSegments || maxExtinfDuration <= 0) {
    return playlistText;
  }

  const normalizedTargetDuration = Math.max(2, Math.ceil(maxExtinfDuration));
  const output: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#EXT-X-TWITCH-PREFETCH:')) {
      // Handled explicitly below so HLS.js only sees clean standard HLS segments
      continue;
    }

    if (trimmed.startsWith('#EXT-X-TARGETDURATION:')) {
      const currentVal = Number.parseInt(
        trimmed.slice('#EXT-X-TARGETDURATION:'.length).trim(),
        10
      );
      if (Number.isFinite(currentVal) && currentVal > normalizedTargetDuration) {
        output.push(`#EXT-X-TARGETDURATION:${normalizedTargetDuration}`);
        continue;
      }
    }

    output.push(line);
  }

  // Promote at most the first in-flight prefetch segment (Prefetch 0)
  const firstPrefetch = prefetchUrls.find((url) => !existingSegmentUrls.has(url));
  if (firstPrefetch) {
    if (lastProgramDateTimeMs !== null) {
      const nextPdt = new Date(
        lastProgramDateTimeMs + Math.round(lastExtinfDuration * 1000)
      ).toISOString();
      output.push(`#EXT-X-PROGRAM-DATE-TIME:${nextPdt}`);
    }
    output.push(`#EXTINF:${lastExtinfDuration.toFixed(3)},live`);
    output.push(firstPrefetch);
  }

  return `${output.join('\n')}\n`;
}

