import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeContainerScrollDelta,
  computeSafeScrollDelta,
  computeZoneFallbackOrder,
  cycleTabOrder,
  findColumnTransitionCandidate,
  findCrossZoneCandidate,
  findNextSpatialCandidate,
  findTopMostCandidate,
  resolvePlayerNavIntent,
  resolvePlayerVerticalShortcut,
  selectFocusFallbackCandidate,
  type FocusFallbackCandidate,
  type SpatialCandidate,
} from './spatialNav';

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

describe('findNextSpatialCandidate', () => {
  const layout: Array<SpatialCandidate<string>> = [
    // Top bar row
    { id: 'nav-followed', rect: rect(300, 16, 90, 36) },
    { id: 'nav-live', rect: rect(420, 16, 60, 36) },
    { id: 'nav-login', rect: rect(510, 16, 70, 36) },
    { id: 'nav-settings', rect: rect(610, 16, 80, 36) },
    // Hero CTA row
    { id: 'hero-watch', rect: rect(900, 400, 140, 48) },
    { id: 'hero-follow', rect: rect(1060, 400, 120, 48) },
    // 3-column card grid
    { id: 'card-0', rect: rect(60, 600, 400, 260) },
    { id: 'card-1', rect: rect(490, 600, 400, 260) },
    { id: 'card-2', rect: rect(920, 600, 400, 260) },
    { id: 'card-3', rect: rect(60, 900, 400, 260) },
  ];

  it('moves cleanly across top bar items with ArrowRight and ArrowLeft', () => {
    const cur = layout[0].rect;
    const others = layout.filter((c) => c.id !== 'nav-followed');
    assert.equal(findNextSpatialCandidate(cur, others, 'ArrowRight'), 'nav-live');

    const liveCur = layout[1].rect;
    const liveOthers = layout.filter((c) => c.id !== 'nav-live');
    assert.equal(findNextSpatialCandidate(liveCur, liveOthers, 'ArrowLeft'), 'nav-followed');
    assert.equal(findNextSpatialCandidate(liveCur, liveOthers, 'ArrowRight'), 'nav-login');
  });

  it('moves vertically from grid cards up and down accurately', () => {
    const card0 = layout.find((c) => c.id === 'card-0')!;
    const others0 = layout.filter((c) => c.id !== 'card-0');
    assert.equal(findNextSpatialCandidate(card0.rect, others0, 'ArrowDown'), 'card-3');
    assert.equal(findNextSpatialCandidate(card0.rect, others0, 'ArrowRight'), 'card-1');

    // card-2 center X (1120) aligns directly under hero-follow center X (1120)
    const card2 = layout.find((c) => c.id === 'card-2')!;
    const others2 = layout.filter((c) => c.id !== 'card-2');
    assert.equal(findNextSpatialCandidate(card2.rect, others2, 'ArrowUp'), 'hero-follow');

    const heroFollow = layout.find((c) => c.id === 'hero-follow')!;
    const othersFollow = layout.filter((c) => c.id !== 'hero-follow');
    assert.equal(findNextSpatialCandidate(heroFollow.rect, othersFollow, 'ArrowLeft'), 'hero-watch');
  });

  it('returns null when no element exists in that direction', () => {
    const topItem = layout[0];
    const others = layout.filter((c) => c.id !== topItem.id);
    assert.equal(findNextSpatialCandidate(topItem.rect, others, 'ArrowUp'), null);
  });

  it('never jumps horizontally across distant rows or skips intermediate tab rows vertically', () => {
    const settingsLayout: Array<SpatialCandidate<string>> = [
      { id: 'top-settings', rect: rect(738, 21, 60, 32) },
      { id: 'top-watch', rect: rect(1164, 18, 84, 38) },
      { id: 'tab-playback', rect: rect(902, 138, 165, 40) },
      { id: 'tab-flatpak', rect: rect(1077, 138, 163, 40) },
      { id: 'seg-overlay', rect: rect(690, 394, 165, 36) },
      { id: 'seg-hidden', rect: rect(1039, 394, 140, 36) },
    ];

    const topSettings = settingsLayout.find((c) => c.id === 'top-settings')!;
    assert.equal(
      findNextSpatialCandidate(
        topSettings.rect,
        settingsLayout.filter((c) => c.id !== 'top-settings'),
        'ArrowDown'
      ),
      'tab-playback'
    );

    const tabFlatpak = settingsLayout.find((c) => c.id === 'tab-flatpak')!;
    assert.equal(
      findNextSpatialCandidate(
        tabFlatpak.rect,
        settingsLayout.filter((c) => c.id !== 'tab-flatpak'),
        'ArrowRight'
      ),
      null
    );

    const segHidden = settingsLayout.find((c) => c.id === 'seg-hidden')!;
    assert.equal(
      findNextSpatialCandidate(
        segHidden.rect,
        settingsLayout.filter((c) => c.id !== 'seg-hidden'),
        'ArrowRight'
      ),
      null
    );
  });

  it('never leaps diagonally to another row on ArrowLeft/ArrowRight at row edges', () => {
    const heroAndChips: Array<SpatialCandidate<string>> = [
      { id: 'hero-watch', rect: rect(1048, 470, 128, 54) },
      { id: 'hero-pin', rect: rect(1318, 470, 88, 54) },
      { id: 'chip-wow', rect: rect(635, 609, 154, 38) },
      { id: 'chip-gta', rect: rect(1085, 609, 160, 38) },
      { id: 'chip-row2', rect: rect(312, 659, 200, 38) },
    ];

    assert.equal(
      findNextSpatialCandidate(
        heroAndChips[0].rect,
        heroAndChips.filter((c) => c.id !== 'hero-watch'),
        'ArrowLeft'
      ),
      null
    );

    assert.equal(
      findNextSpatialCandidate(
        heroAndChips[3].rect,
        heroAndChips.filter((c) => c.id !== 'chip-gta'),
        'ArrowRight'
      ),
      null
    );

    assert.equal(
      findNextSpatialCandidate(
        heroAndChips[4].rect,
        heroAndChips.filter((c) => c.id !== 'chip-row2'),
        'ArrowRight'
      ),
      null
    );
  });

  it('never skips an immediately adjacent right-aligned Settings row on ArrowDown and rejects distant sideways ArrowUp targets', () => {
    const settingsRows: Array<SpatialCandidate<string>> = [
      { id: 'q-1080p60', rect: rect(990, 306, 66, 36) },
      { id: 'q-1080p30', rect: rect(1064, 306, 68, 36) },
      { id: 'q-720p60', rect: rect(1138, 306, 58, 36) },
      { id: 'prev-on', rect: rect(1214, 379, 45, 36) },
      { id: 'prev-off', rect: rect(1261, 379, 48, 36) },
      { id: 'prev-360p', rect: rect(1131, 450, 77, 36) },
    ];

    for (const srcId of ['q-1080p60', 'q-1080p30', 'q-720p60']) {
      const src = settingsRows.find((c) => c.id === srcId)!;
      assert.equal(
        findNextSpatialCandidate(
          src.rect,
          settingsRows.filter((c) => c.id !== srcId),
          'ArrowDown'
        ),
        'prev-on'
      );
    }

    const prevOn = settingsRows.find((c) => c.id === 'prev-on')!;
    assert.equal(
      findNextSpatialCandidate(
        prevOn.rect,
        settingsRows.filter((c) => c.id !== 'prev-on'),
        'ArrowLeft'
      ),
      null
    );

    const followedMain: Array<SpatialCandidate<string>> = [
      { id: 'refresh-btn', rect: rect(1220, 133, 160, 40) },
      { id: 'card1-open', rect: rect(333, 529, 127, 40) },
    ];
    assert.equal(
      findNextSpatialCandidate(followedMain[1].rect, [followedMain[0]], 'ArrowUp'),
      null
    );
  });

  it('never drifts sideways onto uneven same-row controls or out of sidebar columns on Up/Down', () => {
    const unevenLayout: Array<SpatialCandidate<string>> = [
      { id: 'row1-left', rect: rect(60, 20, 120, 44) },
      { id: 'row1-right-offset', rect: rect(240, 34, 90, 32) },
      { id: 'row2-left', rect: rect(60, 96, 140, 42) },
      { id: 'side-0-watch', rect: rect(20, 200, 170, 52) },
      { id: 'side-0-pin', rect: rect(196, 210, 32, 32) },
      { id: 'side-1-watch', rect: rect(20, 260, 170, 52) },
      { id: 'side-1-pin', rect: rect(196, 270, 32, 32) },
      { id: 'grid-0-card', rect: rect(300, 218, 360, 240) },
    ];

    const row1Left = unevenLayout[0];
    assert.equal(
      findNextSpatialCandidate(
        row1Left.rect,
        unevenLayout.filter((c) => c.id !== 'row1-left'),
        'ArrowDown'
      ),
      'row2-left'
    );

    const side0Watch = unevenLayout.find((c) => c.id === 'side-0-watch')!;
    assert.equal(
      findNextSpatialCandidate(
        side0Watch.rect,
        unevenLayout.filter((c) => c.id !== 'side-0-watch'),
        'ArrowDown'
      ),
      'side-1-watch'
    );

    const side1Pin = unevenLayout.find((c) => c.id === 'side-1-pin')!;
    assert.equal(
      findNextSpatialCandidate(
        side1Pin.rect,
        unevenLayout.filter((c) => c.id !== 'side-1-pin'),
        'ArrowUp'
      ),
      'side-0-pin'
    );
  });

  it('stays in the aligned vertical column rather than jumping sideways to a slightly higher adjacent column', () => {
    const colLayout: Array<SpatialCandidate<string>> = [
      { id: 'colA-top', rect: rect(340, 100, 120, 44) },
      { id: 'colA-below', rect: rect(340, 324, 120, 44) },
      { id: 'colB-sideways', rect: rect(620, 204, 120, 44) },
    ];
    assert.equal(
      findNextSpatialCandidate(
        colLayout[0].rect,
        colLayout.filter((c) => c.id !== 'colA-top'),
        'ArrowDown'
      ),
      'colA-below'
    );
  });

  it('steps across card footer buttons horizontally without letting the next tall card thumbnail hijack focus', () => {
    const cardFooterLayout: Array<SpatialCandidate<string>> = [
      { id: 'card0-hide', rect: rect(630, 452, 32, 32) },
      { id: 'card1-thumb', rect: rect(690, 200, 360, 240) },
      { id: 'card1-pin', rect: rect(860, 452, 60, 32) },
    ];
    assert.equal(
      findNextSpatialCandidate(
        cardFooterLayout[0].rect,
        cardFooterLayout.filter((c) => c.id !== 'card0-hide'),
        'ArrowRight'
      ),
      'card1-pin'
    );
  });
});

describe('findCrossZoneCandidate', () => {
  it('enters Main from Sidebar smoothly and prefers the nearest entering column over a far second column', () => {
    const sidebarPin = rect(237, 646, 30, 30);
    const loginPanels: Array<SpatialCandidate<string>> = [
      { id: 'col1-use-local', rect: rect(345, 530, 160, 44) },
      { id: 'col2-qr-btn', rect: rect(909, 642, 180, 44) },
    ];
    assert.equal(findCrossZoneCandidate(sidebarPin, loginPanels, 'ArrowRight'), 'col1-use-local');
  });

  it('returns to the vertically closest sidebar item when pressing Left from main content', () => {
    const mainCard = rect(340, 520, 110, 42);
    const sidebarItems: Array<SpatialCandidate<string>> = [
      { id: 'side-top', rect: rect(20, 140, 180, 44) },
      { id: 'side-mid', rect: rect(20, 515, 180, 44) },
      { id: 'side-bot', rect: rect(20, 760, 180, 44) },
    ];
    assert.equal(findCrossZoneCandidate(mainCard, sidebarItems, 'ArrowLeft'), 'side-mid');
  });
});

describe('findTopMostCandidate', () => {
  it('selects the topmost (and leftmost on the top row) control in a Settings sub-menu instead of a same-height lower control', () => {
    const systemSheetControls: Array<SpatialCandidate<string>> = [
      { id: 'system-mid-same-height', rect: rect(360, 420, 180, 40) },
      { id: 'system-top-right', rect: rect(560, 142, 140, 38) },
      { id: 'system-top-left', rect: rect(360, 140, 170, 38) },
      { id: 'system-bottom', rect: rect(360, 680, 180, 40) },
    ];
    assert.equal(findTopMostCandidate(systemSheetControls), 'system-top-left');
    assert.equal(findTopMostCandidate([]), null);
  });
});

describe('computeZoneFallbackOrder', () => {
  const desktopSettingsLayout = {
    hasTopBanner: true,
    hasHeader: true,
    hasFloatingPill: false,
    hasSidebar: true,
    hasSettingsNav: true,
    hasMain: true,
    sidebarStackedAboveMain: false,
    settingsNavHorizontal: false,
  };

  it('routes desktop sidebar -> settings-nav -> main horizontally and header <-> top-banner vertically', () => {
    assert.deepEqual(
      computeZoneFallbackOrder('header', 'ArrowUp', desktopSettingsLayout),
      ['top-banner']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('top-banner', 'ArrowDown', desktopSettingsLayout),
      ['header', 'settings-nav', 'main', 'sidebar']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('sidebar', 'ArrowRight', desktopSettingsLayout),
      ['settings-nav', 'main']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowLeft', desktopSettingsLayout),
      ['sidebar']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowRight', desktopSettingsLayout),
      ['main']
    );
  });

  it('routes mobile stacked layout cleanly (Header -> Sidebar -> Quick-Jump Strip -> Main)', () => {
    const mobileSettingsLayout = {
      hasTopBanner: false,
      hasHeader: true,
      hasFloatingPill: false,
      hasSidebar: true,
      hasSettingsNav: true,
      hasMain: true,
      sidebarStackedAboveMain: true,
      settingsNavHorizontal: true,
    };

    assert.deepEqual(
      computeZoneFallbackOrder('sidebar', 'ArrowDown', mobileSettingsLayout),
      ['settings-nav', 'main']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowUp', mobileSettingsLayout),
      ['sidebar', 'header']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowDown', mobileSettingsLayout),
      ['main']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('main', 'ArrowUp', mobileSettingsLayout),
      ['settings-nav', 'sidebar', 'header']
    );
  });

  it('routes desktop horizontal top settings tabs cleanly to sidebar (Left), main (Down), and header (Up)', () => {
    const desktopTopSettingsLayout = {
      hasTopBanner: false,
      hasHeader: true,
      hasFloatingPill: false,
      hasSidebar: true,
      hasSettingsNav: true,
      hasMain: true,
      sidebarStackedAboveMain: false,
      settingsNavHorizontal: true,
    };

    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowLeft', desktopTopSettingsLayout),
      ['sidebar']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowDown', desktopTopSettingsLayout),
      ['main']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('settings-nav', 'ArrowUp', desktopTopSettingsLayout),
      ['header']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('main', 'ArrowUp', desktopTopSettingsLayout),
      ['settings-nav', 'header']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('main', 'ArrowLeft', desktopTopSettingsLayout),
      ['sidebar']
    );
    assert.deepEqual(
      computeZoneFallbackOrder('sidebar', 'ArrowRight', desktopTopSettingsLayout),
      ['main']
    );
  });
});

describe('findColumnTransitionCandidate', () => {
  it('handles both desktop side-by-side columns and mobile stacked columns cleanly', () => {
    const leftCol = rect(20, 120, 360, 300);
    const rightColStacked = rect(20, 440, 360, 300);
    const leftBtn = rect(40, 360, 160, 42);
    const rightBtn = rect(40, 470, 180, 42);

    assert.equal(
      findColumnTransitionCandidate(
        leftBtn,
        leftCol,
        [{ rect: rightColStacked, items: [{ id: 'col2-btn', rect: rightBtn }] }],
        'ArrowDown'
      ),
      'col2-btn'
    );
    assert.equal(
      findColumnTransitionCandidate(
        rightBtn,
        rightColStacked,
        [{ rect: leftCol, items: [{ id: 'col1-btn', rect: leftBtn }] }],
        'ArrowUp'
      ),
      'col1-btn'
    );
  });
});

describe('computeSafeScrollDelta & computeContainerScrollDelta', () => {
  it('scrolls focused elements out from under sticky top chrome without over-scrolling', () => {
    // Sticky header bottom is at 72px; element top is at 50px -> scroll up by -38px to leave 16px breathing room (72 + 16 - 50)
    assert.equal(
      computeSafeScrollDelta({
        targetTop: 50,
        targetBottom: 90,
        viewportHeight: 900,
        stickyTopBottom: 72,
      }),
      -38
    );

    // Element comfortably inside safe zone -> 0 scroll
    assert.equal(
      computeSafeScrollDelta({
        targetTop: 150,
        targetBottom: 400,
        viewportHeight: 900,
        stickyTopBottom: 112,
      }),
      0
    );

    // Element partially below bottom of viewport -> scroll down just enough
    assert.equal(
      computeSafeScrollDelta({
        targetTop: 720,
        targetBottom: 920,
        viewportHeight: 900,
        stickyTopBottom: 72,
      }),
      44
    );

    // Sub-pane container scroll
    assert.equal(
      computeContainerScrollDelta({
        targetTop: 185,
        targetBottom: 235,
        containerTop: 200,
        containerBottom: 600,
      }),
      -25
    );
  });
});

describe('selectFocusFallbackCandidate', () => {
  const pool: Array<FocusFallbackCandidate<string>> = [
    {
      id: 'nav-playback',
      testId: 'settings-nav-playback',
      zone: 'settings-nav',
      rect: rect(40, 200, 180, 36),
    },
    {
      id: 'updates-btn',
      focusKey: 'updates-primary-action',
      testId: 'settings-install-update-btn',
      groupId: 'updates-card',
      zone: 'main',
      rect: rect(360, 260, 160, 36),
    },
    {
      id: 'check-btn',
      testId: 'settings-check-updates-btn',
      groupId: 'updates-card',
      zone: 'main',
      rect: rect(540, 260, 130, 36),
    },
    {
      id: 'search-input',
      focusKey: 'search-query-input',
      testId: 'search-channels-input',
      groupId: 'search-form',
      zone: 'main',
      rect: rect(300, 180, 420, 48),
    },
  ];

  it('recovers focus via focusKey / fallbackKey / group instead of jumping back to settings left tabs', () => {
    // Swapping Check for Updates -> Install Update keeps focus on the Updates primary action
    assert.equal(
      selectFocusFallbackCandidate(
        {
          focusKey: 'updates-primary-action',
          testId: 'settings-check-updates-btn',
          groupId: 'updates-card',
          indexInGroup: 0,
          zone: 'main',
          rect: rect(360, 260, 150, 36),
        },
        pool
      ),
      'updates-btn'
    );

    // Clearing Search input unmounts Clear X -> jumps directly back to Search input via fallbackKey
    assert.equal(
      selectFocusFallbackCandidate(
        {
          testId: 'search-clear-btn',
          fallbackKey: 'search-query-input',
          groupId: 'search-form',
          indexInGroup: 1,
          zone: 'main',
          rect: rect(690, 190, 28, 28),
        },
        pool
      ),
      'search-input'
    );
  });
});

describe('cycleTabOrder', () => {
  it('wraps around forward and backward cleanly for LB/RB controller bumpers across 5 tabs starting with Followed', () => {
    const tabs = ['followed', 'browse', 'search', 'login', 'settings'] as const;
    assert.equal(cycleTabOrder(tabs, 'followed', 1), 'browse');
    assert.equal(cycleTabOrder(tabs, 'browse', 1), 'search');
    assert.equal(cycleTabOrder(tabs, 'settings', 1), 'followed');
    assert.equal(cycleTabOrder(tabs, 'followed', -1), 'settings');
  });
});

describe('resolvePlayerVerticalShortcut & resolvePlayerNavIntent', () => {
  it('routes ArrowUp from left bottom bar controls to top-left Back and Channels Sidebar tab', () => {
    assert.deepEqual(
      resolvePlayerVerticalShortcut('ArrowUp', { zone: 'bottom-left', control: 'play' }),
      { zone: 'top-header', control: 'back' }
    );
    assert.deepEqual(
      resolvePlayerVerticalShortcut('ArrowUp', { zone: 'bottom-left', control: 'live' }),
      { zone: 'top-header', control: 'channels-tab' }
    );
    assert.deepEqual(
      resolvePlayerVerticalShortcut('ArrowUp', { zone: 'bottom-left', control: 'volume' }),
      { zone: 'top-header', control: 'channels-tab' }
    );
    assert.deepEqual(
      resolvePlayerVerticalShortcut('ArrowDown', { zone: 'top-header', control: 'back' }),
      { zone: 'bottom-left', control: 'play' }
    );
    assert.deepEqual(
      resolvePlayerVerticalShortcut('ArrowDown', { zone: 'top-header', control: 'channels-tab' }),
      { zone: 'bottom-left', control: 'live' }
    );
  });

  it('wakes OSD on any D-Pad press when hidden and transitions symmetrically between bottom-right OSD, Follow, and Chat', () => {
    assert.deepEqual(
      resolvePlayerNavIntent('ArrowDown', {
        osdVisible: false,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'none',
      }),
      { kind: 'wake-osd' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowUp', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'hidden',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'osd-bottom',
        focusedControl: 'quality',
      }),
      { kind: 'focus-target', target: 'follow' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowDown', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'osd-top',
        focusedControl: 'follow',
      }),
      { kind: 'focus-target', target: 'quality' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowUp', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'osd-bottom',
        focusedControl: 'quality',
      }),
      { kind: 'focus-target', target: 'chat-input' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowUp', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        focusedArea: 'chat-overlay-box',
      }),
      { kind: 'focus-target', target: 'chat-event-action' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowLeft', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        focusedArea: 'chat-event-action',
      }),
      { kind: 'focus-target', target: 'follow' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        focusedArea: 'osd-top',
        focusedControl: 'follow',
      }),
      { kind: 'focus-target', target: 'chat-event-action' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: false,
        focusedArea: 'osd-top',
        focusedControl: 'follow',
      }),
      { kind: 'focus-target', target: 'chat-overlay-box' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'osd-bottom',
        focusedControl: 'quality',
      }),
      { kind: 'focus-target', target: 'chat-overlay-box' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowUp', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'chat-composer',
      }),
      { kind: 'focus-target', target: 'chat-overlay-box' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowUp', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'chat-panel',
      }),
      { kind: 'focus-target', target: 'chat-overlay-box' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        focusedArea: 'chat-overlay-box',
      }),
      { kind: 'stay' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        hasChannelCardBtn: true,
        focusedArea: 'osd-top',
        focusedControl: 'follow',
      }),
      { kind: 'focus-target', target: 'channel-card' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowLeft', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasChannelCardBtn: true,
        focusedArea: 'osd-top',
        focusedControl: 'channel-card',
      }),
      { kind: 'focus-target', target: 'follow' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowRight', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        hasChannelCardBtn: true,
        focusedArea: 'osd-top',
        focusedControl: 'channel-card',
      }),
      { kind: 'focus-target', target: 'chat-event-action' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowLeft', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasTopChatBanner: true,
        hasChannelCardBtn: true,
        focusedArea: 'chat-event-action',
      }),
      { kind: 'focus-target', target: 'channel-card' }
    );

    assert.deepEqual(
      resolvePlayerNavIntent('ArrowDown', {
        osdVisible: true,
        hasOpenModal: false,
        hasOpenMenu: false,
        chatMode: 'overlay',
        chatLayoutEditing: false,
        isScrollPaused: false,
        hasChannelCardBtn: true,
        focusedArea: 'osd-top',
        focusedControl: 'channel-card',
      }),
      { kind: 'focus-target', target: 'quality' }
    );
  });
});
