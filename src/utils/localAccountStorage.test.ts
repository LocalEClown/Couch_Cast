import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CURATED_CHANNELS } from '../data/channels.ts';
import {
  clearAllCouchCastStorage,
  LOCAL_STORAGE_KEYS,
  loadLocalAccountSnapshot,
  MAX_PINNED_CHANNELS,
  partitionSidebarChannels,
  saveLocalAccountSnapshot,
  togglePinnedLogin,
} from './localAccountStorage.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('togglePinnedLogin', () => {
  it('allows up to 3 pinned channels and blocks a 4th until one is unpinned', () => {
    let pins: string[] = [];
    for (const ch of ['alpha', 'bravo', 'charlie']) {
      const res = togglePinnedLogin(pins, ch);
      assert.equal(res.added, true);
      assert.equal(res.limitReached, false);
      pins = res.pinned;
    }
    assert.equal(pins.length, MAX_PINNED_CHANNELS);

    const fourth = togglePinnedLogin(pins, 'delta');
    assert.equal(fourth.limitReached, true);
    assert.equal(fourth.added, false);
    assert.deepEqual(fourth.pinned, ['alpha', 'bravo', 'charlie']);

    const unpin = togglePinnedLogin(pins, 'bravo');
    assert.equal(unpin.added, false);
    assert.equal(unpin.limitReached, false);
    assert.deepEqual(unpin.pinned, ['alpha', 'charlie']);
  });
});

describe('local-only account persistence', () => {
  it('only persists to storage when using a Local Only account', () => {
    const storage = createMemoryStorage();
    saveLocalAccountSnapshot(
      {
        user: null,
        followedLogins: ['esl_cs', 'nasa'],
        pinnedLogins: ['esl_cs'],
        chatSettings: {
          mode: 'docked',
          opacity: 80,
          fontSize: 'compact',
          showTimestamps: true,
          enableBttvGlobal: true,
          enableBttvChannel: true,
          widthPercent: 30,
        },
        quality: '720p60',
        videoPreview: { enabled: false, quality: '480p' },
        sidebarSettings: { showSidebar: false, showPinned: false, showSuggestions: false, widthPx: 320 },
      },
      storage
    );
    assert.equal(storage.length, 0);

    saveLocalAccountSnapshot(
      {
        user: 'fedoragamer',
        followedLogins: ['esl_cs', 'nasa'],
        pinnedLogins: ['nasa'],
        chatSettings: {
          mode: 'fullscreen-docked',
          opacity: 80,
          fontSize: 'compact',
          showTimestamps: true,
          enableBttvGlobal: true,
          enableBttvChannel: true,
          widthPercent: 30,
          streamOffsetPercent: -14,
          chatDelaySeconds: 4.5,
        },
        quality: '720p60',
        videoPreview: { enabled: false, quality: '480p' },
        sidebarSettings: { showSidebar: true, showPinned: true, showSuggestions: false, widthPx: 340 },
      },
      storage
    );
    assert.ok(storage.getItem(LOCAL_STORAGE_KEYS.user) === 'fedoragamer');

    const loaded = loadLocalAccountSnapshot(storage);
    assert.equal(loaded.user, 'fedoragamer');
    assert.equal(loaded.chatSettings.mode, 'fullscreen-docked');
    assert.equal(loaded.chatSettings.streamOffsetPercent, -14);
    assert.equal(loaded.chatSettings.chatDelaySeconds, 4.5);
    assert.deepEqual(loaded.pinnedLogins, ['nasa']);
    assert.equal(loaded.sidebarSettings.showSuggestions, false);
    assert.equal(loaded.sidebarSettings.widthPx, 340);
    assert.equal(loaded.quality, '720p60');

    clearAllCouchCastStorage(storage);
    assert.equal(storage.length, 0);
    assert.equal(loadLocalAccountSnapshot(storage).user, null);
  });
});

describe('partitionSidebarChannels', () => {
  it('separates pinned channels at top, live followed channels, and suggested channels without duplicates', () => {
    const followed = [CURATED_CHANNELS[0], { ...CURATED_CHANNELS[1], isLive: false }];
    const result = partitionSidebarChannels({
      pinnedLogins: [CURATED_CHANNELS[0].login],
      followedChannels: followed,
      directoryChannels: CURATED_CHANNELS,
      followedStatusMap: {},
      showPinned: true,
    });

    assert.equal(result.pinned.length, 1);
    assert.equal(result.pinned[0].login, CURATED_CHANNELS[0].login);
    assert.equal(result.followedLive.length, 0);
    assert.equal(
      result.suggestions.some((c) => c.login === CURATED_CHANNELS[0].login),
      false
    );
  });

  it('includes LocalEClown in suggestions when live even beyond top 6, and excludes when offline', () => {
    const fillerLive = Array.from({ length: 8 }, (_, idx) => ({
      ...CURATED_CHANNELS[0],
      id: `live-filler-${idx}`,
      login: `filler_${idx}`,
      displayName: `Filler_${idx}`,
      isLive: true,
    }));

    const liveLocaleClown = {
      ...CURATED_CHANNELS[0],
      id: 'live-localeclown',
      login: 'localeclown',
      displayName: 'LocalEClown',
      isLive: true,
    };

    const withLive = partitionSidebarChannels({
      pinnedLogins: [],
      followedChannels: [],
      directoryChannels: [...fillerLive, liveLocaleClown],
      followedStatusMap: {},
      showPinned: true,
    });
    assert.equal(withLive.suggestions.length, 6);
    assert.equal(withLive.suggestions[0].login, 'localeclown');

    const withOffline = partitionSidebarChannels({
      pinnedLogins: [],
      followedChannels: [],
      directoryChannels: [...fillerLive, { ...liveLocaleClown, isLive: false }],
      followedStatusMap: {},
      showPinned: true,
    });
    assert.equal(
      withOffline.suggestions.some((c) => c.login === 'localeclown'),
      false
    );

    const whenFollowed = partitionSidebarChannels({
      pinnedLogins: [],
      followedChannels: [liveLocaleClown],
      directoryChannels: [...fillerLive, liveLocaleClown],
      followedStatusMap: {},
      showPinned: true,
    });
    assert.equal(
      whenFollowed.suggestions.some((c) => c.login === 'localeclown'),
      false
    );
  });
});
