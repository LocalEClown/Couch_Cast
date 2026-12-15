import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CURATED_CHANNELS } from '../data/channels.ts';
import {
  clearAllCouchCastStorage,
  LOCAL_STORAGE_KEYS,
  loadLocalAccountSnapshot,
  partitionSidebarChannels,
  sanitizeLocalAccountSnapshot,
  saveLocalAccountSnapshot,
  toggleHiddenLogin,
  togglePinnedLogin,
} from './localAccountStorage.ts';
import {
  clearUserPreferences,
  loadUserPreferences,
  saveUserPreferences,
} from '../server/userPreferencesStore.ts';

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
  it('allows pinning any number of channels without a 3-channel limit and toggles off individually', () => {
    let pins: string[] = [];
    for (const ch of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']) {
      const res = togglePinnedLogin(pins, ch);
      assert.equal(res.added, true);
      assert.equal(res.limitReached, false);
      pins = res.pinned;
    }
    assert.deepEqual(pins, ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']);

    const unpin = togglePinnedLogin(pins, 'bravo');
    assert.equal(unpin.added, false);
    assert.equal(unpin.limitReached, false);
    assert.deepEqual(unpin.pinned, ['alpha', 'charlie', 'delta', 'echo', 'foxtrot']);
  });
});

describe('account and preferences persistence', () => {
  it('persists overlay settings, sidebar, and playback preferences even when anonymous', () => {
    const storage = createMemoryStorage();
    saveLocalAccountSnapshot(
      {
        user: null,
        authMode: 'anonymous',
        sessionToken: null,
        followedLogins: ['esl_cs', 'nasa'],
        pinnedLogins: ['esl_cs'],
        hiddenLogins: ['filler_bad'],
        chatSettings: {
          mode: 'docked',
          opacity: 80,
          fontSize: 'compact',
          showTimestamps: true,
          enableBttvGlobal: true,
          enableBttvChannel: true,
          widthPercent: 14,
          overlayXPercent: null,
          overlayYPercent: null,
          overlayHeightPercent: null,
          streamOffsetPercent: 0,
          chatDelaySeconds: 2,
        },
        quality: '720p60',
        videoPreview: { enabled: false, quality: '480p' },
        sidebarSettings: { showSidebar: false, showPinned: false, showSuggestions: false, widthPx: 320 },
      },
      storage
    );

    const loadedAnon = loadLocalAccountSnapshot(storage);
    assert.equal(loadedAnon.user, null);
    assert.equal(loadedAnon.authMode, 'anonymous');
    assert.equal(loadedAnon.chatSettings.mode, 'docked');
    assert.equal(loadedAnon.chatSettings.widthPercent, 14);
    assert.equal(loadedAnon.chatSettings.chatDelaySeconds, 2);
    assert.equal(loadedAnon.quality, '720p60');
    assert.equal(loadedAnon.sidebarSettings.showSidebar, false);
    assert.deepEqual(loadedAnon.pinnedLogins, ['esl_cs']);
  });

  it('persists local user account and customized overlay layout across sessions', () => {
    const storage = createMemoryStorage();
    saveLocalAccountSnapshot(
      {
        user: 'fedoragamer',
        authMode: 'local',
        sessionToken: null,
        followedLogins: ['esl_cs', 'nasa'],
        pinnedLogins: ['nasa'],
        hiddenLogins: [],
        chatSettings: {
          mode: 'fullscreen-docked',
          opacity: 80,
          fontSize: 'compact',
          showTimestamps: true,
          enableBttvGlobal: true,
          enableBttvChannel: true,
          widthPercent: 16,
          overlayXPercent: null,
          overlayYPercent: null,
          overlayHeightPercent: null,
          streamOffsetPercent: -14,
          chatDelaySeconds: 4.5,
        },
        quality: '720p60',
        videoPreview: { enabled: false, quality: '480p' },
        sidebarSettings: { showSidebar: true, minimized: true, showPinned: true, showSuggestions: false, widthPx: 340 },
      },
      storage
    );
    assert.equal(storage.getItem(LOCAL_STORAGE_KEYS.user), 'fedoragamer');

    const loaded = loadLocalAccountSnapshot(storage);
    assert.equal(loaded.user, 'fedoragamer');
    assert.equal(loaded.authMode, 'local');
    assert.equal(loaded.chatSettings.mode, 'fullscreen-docked');
    assert.equal(loaded.chatSettings.widthPercent, 16);
    assert.equal(loaded.chatSettings.streamOffsetPercent, -14);
    assert.equal(loaded.chatSettings.chatDelaySeconds, 4.5);
    assert.deepEqual(loaded.pinnedLogins, ['nasa']);
    assert.equal(loaded.sidebarSettings.minimized, true);
    assert.equal(loaded.sidebarSettings.showSuggestions, false);
    assert.equal(loaded.sidebarSettings.widthPx, 340);
    assert.equal(loaded.quality, '720p60');

    clearAllCouchCastStorage(storage);
    assert.equal(storage.length, 0);
    assert.equal(loadLocalAccountSnapshot(storage).user, null);
  });

  it('persists OAuth account session token and login across sessions', () => {
    const storage = createMemoryStorage();
    saveLocalAccountSnapshot(
      {
        user: 'alexliver',
        authMode: 'oauth',
        sessionToken: 'test-oauth-session-token-12345',
        followedLogins: ['esl_cs'],
        pinnedLogins: [],
        hiddenLogins: ['muted_streamer'],
        chatSettings: {
          mode: 'overlay',
          opacity: 65,
          fontSize: 'large',
          showTimestamps: false,
          enableBttvGlobal: true,
          enableBttvChannel: true,
          widthPercent: 28,
          overlayXPercent: null,
          overlayYPercent: null,
          overlayHeightPercent: null,
          streamOffsetPercent: 0,
          chatDelaySeconds: 0,
        },
        quality: '1080p60',
        videoPreview: { enabled: true, quality: '360p' },
        sidebarSettings: { showSidebar: true, showPinned: true, showSuggestions: true, widthPx: 280 },
      },
      storage
    );

    const loaded = loadLocalAccountSnapshot(storage);
    assert.equal(loaded.user, 'alexliver');
    assert.equal(loaded.authMode, 'oauth');
    assert.equal(loaded.sessionToken, 'test-oauth-session-token-12345');
    assert.deepEqual(loaded.hiddenLogins, ['muted_streamer']);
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

    const fivePins = CURATED_CHANNELS.slice(0, 5).map((c) => c.login);
    const multiPinned = partitionSidebarChannels({
      pinnedLogins: fivePins,
      followedChannels: CURATED_CHANNELS,
      directoryChannels: CURATED_CHANNELS,
      followedStatusMap: {},
      showPinned: true,
    });
    assert.equal(multiPinned.pinned.length, 5);
    assert.deepEqual(
      multiPinned.pinned.map((c) => c.login),
      fivePins
    );
  });

  it('caps sidebar suggestions to 4, prioritizes live LocalEClown, and filters hidden channels', () => {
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
    assert.equal(withLive.suggestions.length, 4);
    assert.equal(withLive.suggestions[0].login, 'localeclown');

    const withHidden = partitionSidebarChannels({
      pinnedLogins: [],
      followedChannels: [],
      directoryChannels: [...fillerLive, liveLocaleClown],
      followedStatusMap: {},
      showPinned: true,
      hiddenLogins: ['localeclown', 'filler_0'],
    });
    assert.equal(withHidden.suggestions.length, 4);
    assert.equal(withHidden.suggestions.some((c) => c.login === 'localeclown'), false);
    assert.equal(withHidden.suggestions.some((c) => c.login === 'filler_0'), false);

    const toggled = toggleHiddenLogin(['filler_0'], 'LocalEClown');
    assert.equal(toggled.hiddenNow, true);
    assert.deepEqual(toggled.hidden, ['filler_0', 'localeclown']);
    const unhidden = toggleHiddenLogin(toggled.hidden, 'localeclown');
    assert.equal(unhidden.hiddenNow, false);
    assert.deepEqual(unhidden.hidden, ['filler_0']);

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

describe('sanitizeLocalAccountSnapshot and disk userPreferencesStore', () => {
  it('clamps and sanitizes chat delay, notification rules, pipPosition, pinned streams, volume, and rejects invalid values', () => {
    const clean = sanitizeLocalAccountSnapshot({
      user: 'CouchViewer',
      authMode: 'invalid-mode',
      sessionToken: 'tok-abcdefgh1234',
      followedLogins: ['NASA', 'nasa', '  esl_cs  ', ''],
      pinnedLogins: ['NASA', 'esl_cs', 'localeclown', 'fourth_should_be_kept', 'fifth_channel', 'nasa'],
      hiddenLogins: ['Spammer', 'spammer'],
      chatSettings: {
        mode: 'docked',
        opacity: 150,
        fontSize: 'compact',
        showTimestamps: true,
        enableBttvGlobal: false,
        enableBttvChannel: true,
        widthPercent: 5,
        streamOffsetPercent: -999,
        chatDelaySeconds: 99,
        notifications: {
          rules: {
            poll: { showTopBanner: false, durationSeconds: 999, showInChat: true },
            prediction: { showTopBanner: true, durationSeconds: 2, showInChat: false },
          },
        },
      },
      quality: '720p60',
      videoPreview: { enabled: false, quality: '480p' },
      sidebarSettings: { showSidebar: false, showPinned: true, showSuggestions: false, widthPx: 999 },
      playerVolume: 150,
      playerMuted: true,
      pipPosition: { xRatio: -0.5, yRatio: 1.8 },
    });

    assert.equal(clean.user, 'couchviewer');
    assert.equal(clean.authMode, 'local');
    assert.equal(clean.sessionToken, 'tok-abcdefgh1234');
    assert.deepEqual(clean.followedLogins, ['nasa', 'esl_cs']);
    assert.deepEqual(clean.pinnedLogins, [
      'nasa',
      'esl_cs',
      'localeclown',
      'fourth_should_be_kept',
      'fifth_channel',
    ]);
    assert.deepEqual(clean.hiddenLogins, ['spammer']);
    assert.equal(clean.chatSettings.mode, 'docked');
    assert.equal(clean.chatSettings.opacity, 95);
    assert.equal(clean.chatSettings.widthPercent, 12);
    assert.equal(clean.chatSettings.chatDelaySeconds, 30);
    assert.equal(clean.chatSettings.streamOffsetPercent, -35);
    assert.equal(clean.chatSettings.notifications?.rules.poll.showTopBanner, false);
    assert.equal(clean.chatSettings.notifications?.rules.poll.durationSeconds, 180);
    assert.equal(clean.chatSettings.notifications?.rules.poll.showInChat, true);
    assert.equal(clean.chatSettings.notifications?.rules.prediction.showInChat, false);
    assert.equal(clean.chatSettings.notifications?.rules.prediction.durationSeconds, 3);
    assert.equal(clean.sidebarSettings.widthPx, 420);
    assert.equal(clean.playerVolume, 100);
    assert.equal(clean.playerMuted, true);
    assert.deepEqual(clean.pipPosition, { xRatio: 0, yRatio: 1 });
  });

  it('persists chat delay, notification rules, pipPosition, pinned streams, and playback settings atomically on disk and clears cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'couchcast-prefs-test-'));
    const prefsFile = path.join(tmpDir, 'preferences.json');
    try {
      const before = loadUserPreferences(prefsFile);
      assert.equal(before.hasSavedState, false);

      saveUserPreferences(
        {
          user: 'couchviewer',
          authMode: 'local',
          sessionToken: null,
          followedLogins: ['esl_cs', 'nasa'],
          pinnedLogins: ['esl_cs', 'nasa'],
          hiddenLogins: ['blocked_ch'],
          chatSettings: {
            mode: 'overlay',
            opacity: 75,
            fontSize: 'standard',
            showTimestamps: true,
            enableBttvGlobal: true,
            enableBttvChannel: false,
            widthPercent: 24,
            overlayXPercent: 60,
            overlayYPercent: 10,
            overlayHeightPercent: 70,
            streamOffsetPercent: -6,
            chatDelaySeconds: 8.5,
            notifications: {
              rules: {
                mention: { showTopBanner: true, durationSeconds: 5, showInChat: true },
                poll: { showTopBanner: false, durationSeconds: 30, showInChat: true },
                prediction: { showTopBanner: true, durationSeconds: 0, showInChat: false },
                'gift-sub': { showTopBanner: true, durationSeconds: 15, showInChat: true },
                sub: { showTopBanner: true, durationSeconds: 12, showInChat: true },
                cheer: { showTopBanner: false, durationSeconds: 12, showInChat: false },
                'hype-train': { showTopBanner: true, durationSeconds: 60, showInChat: true },
                raid: { showTopBanner: true, durationSeconds: 20, showInChat: true },
                announcement: { showTopBanner: true, durationSeconds: 24, showInChat: true },
                pinned: { showTopBanner: true, durationSeconds: 45, showInChat: true },
              },
            },
          },
          quality: '1080p60',
          videoPreview: { enabled: false, quality: '480p' },
          sidebarSettings: { showSidebar: true, showPinned: true, showSuggestions: false, widthPx: 310 },
          playerVolume: 45,
          playerMuted: false,
          pipPosition: { xRatio: 0.25, yRatio: 0.75 },
        },
        prefsFile
      );

      const loaded = loadUserPreferences(prefsFile);
      assert.equal(loaded.hasSavedState, true);
      assert.equal(loaded.snapshot.user, 'couchviewer');
      assert.deepEqual(loaded.snapshot.pinnedLogins, ['esl_cs', 'nasa']);
      assert.deepEqual(loaded.snapshot.hiddenLogins, ['blocked_ch']);
      assert.equal(loaded.snapshot.chatSettings.chatDelaySeconds, 8.5);
      assert.equal(loaded.snapshot.chatSettings.streamOffsetPercent, -6);
      assert.equal(loaded.snapshot.chatSettings.showTimestamps, true);
      assert.equal(loaded.snapshot.chatSettings.notifications?.rules.poll.showTopBanner, false);
      assert.equal(loaded.snapshot.chatSettings.notifications?.rules.prediction.showInChat, false);
      assert.equal(loaded.snapshot.chatSettings.notifications?.rules.cheer.showInChat, false);
      assert.equal(loaded.snapshot.sidebarSettings.showSuggestions, false);
      assert.equal(loaded.snapshot.playerVolume, 45);
      assert.equal(loaded.snapshot.playerMuted, false);
      assert.deepEqual(loaded.snapshot.pipPosition, { xRatio: 0.25, yRatio: 0.75 });

      clearUserPreferences(prefsFile);
      const afterClear = loadUserPreferences(prefsFile);
      assert.equal(afterClear.hasSavedState, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
