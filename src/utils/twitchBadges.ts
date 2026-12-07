export interface TwitchBadgeDef {
  setId: string;
  version: string;
  title: string;
  imageUrl: string;
}

export interface ChatBadgeEntry {
  setId: string;
  version: string;
}

export interface TwitchBadgeLookup {
  channelBySet: Map<string, Map<string, TwitchBadgeDef>>;
  globalBySet: Map<string, Map<string, TwitchBadgeDef>>;
}

function indexBadges(badges: TwitchBadgeDef[]): Map<string, Map<string, TwitchBadgeDef>> {
  const bySet = new Map<string, Map<string, TwitchBadgeDef>>();
  for (const badge of badges) {
    if (!badge.setId || !badge.version || !badge.imageUrl) continue;
    let versions = bySet.get(badge.setId);
    if (!versions) {
      versions = new Map<string, TwitchBadgeDef>();
      bySet.set(badge.setId, versions);
    }
    versions.set(badge.version, badge);
  }
  return bySet;
}

export function buildTwitchBadgeLookup(
  globalBadges: TwitchBadgeDef[],
  channelBadges: TwitchBadgeDef[]
): TwitchBadgeLookup {
  return {
    channelBySet: indexBadges(channelBadges),
    globalBySet: indexBadges(globalBadges),
  };
}

function findHighestNumericVersionAtOrBelow(
  versions: Map<string, TwitchBadgeDef>,
  maxVersion: number,
  minVersion = 0
): TwitchBadgeDef | null {
  let bestVersion = -1;
  let bestDef: TwitchBadgeDef | null = null;
  for (const [verStr, def] of versions.entries()) {
    if (!/^\d+$/.test(verStr)) continue;
    const num = Number.parseInt(verStr, 10);
    if (num >= minVersion && num <= maxVersion && num > bestVersion) {
      bestVersion = num;
      bestDef = def;
    }
  }
  return bestDef;
}

function resolveSubscriberFromMap(
  versions: Map<string, TwitchBadgeDef>,
  rawVersion: string
): TwitchBadgeDef | null {
  const exact = versions.get(rawVersion);
  if (exact) return exact;

  const num = /^\d+$/.test(rawVersion) ? Number.parseInt(rawVersion, 10) : NaN;
  if (Number.isFinite(num)) {
    if (num >= 3000) {
      const tier3 = findHighestNumericVersionAtOrBelow(versions, num, 3000);
      if (tier3) return tier3;
      const tenureMatch = findHighestNumericVersionAtOrBelow(versions, num - 3000, 0);
      if (tenureMatch) return tenureMatch;
    } else if (num >= 2000) {
      const tier2 = findHighestNumericVersionAtOrBelow(versions, num, 2000);
      if (tier2) return tier2;
      const tenureMatch = findHighestNumericVersionAtOrBelow(versions, num - 2000, 0);
      if (tenureMatch) return tenureMatch;
    } else {
      const tier1 = findHighestNumericVersionAtOrBelow(versions, num, 0);
      if (tier1) return tier1;
    }
  }

  return versions.get('0') ?? versions.get('1') ?? versions.values().next().value ?? null;
}

export function resolveChatBadge(
  setId: string,
  version: string,
  lookup: TwitchBadgeLookup
): TwitchBadgeDef | null {
  const channelVersions = lookup.channelBySet.get(setId);
  if (channelVersions && channelVersions.size > 0) {
    const exact = channelVersions.get(version);
    if (exact) return exact;
    if (setId === 'subscriber') {
      const subResolved = resolveSubscriberFromMap(channelVersions, version);
      if (subResolved) return subResolved;
    }
  }

  const globalVersions = lookup.globalBySet.get(setId);
  if (globalVersions && globalVersions.size > 0) {
    const exact = globalVersions.get(version);
    if (exact) return exact;

    if (setId === 'subscriber') {
      const num = /^\d+$/.test(version) ? Number.parseInt(version, 10) % 1000 : 0;
      return (
        findHighestNumericVersionAtOrBelow(globalVersions, num, 0) ??
        globalVersions.get('0') ??
        globalVersions.get('1') ??
        null
      );
    }

    if (setId === 'bits' && /^\d+$/.test(version)) {
      const bitAmount = Number.parseInt(version, 10);
      const bestBit = findHighestNumericVersionAtOrBelow(globalVersions, bitAmount, 0);
      if (bestBit) return bestBit;
    }

    return globalVersions.get('1') ?? globalVersions.get('0') ?? null;
  }

  return null;
}
