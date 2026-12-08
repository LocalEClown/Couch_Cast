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
