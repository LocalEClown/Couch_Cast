import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cycleTabOrder,
  findCrossZoneCandidate,
  findNextSpatialCandidate,
  resolvePlayerVerticalShortcut,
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

    // Pressing ArrowDown from Top Bar Settings must land on Settings section tabs, not skip 256px down to Overlay
    const topSettings = settingsLayout.find((c) => c.id === 'top-settings')!;
    assert.equal(
      findNextSpatialCandidate(
        topSettings.rect,
        settingsLayout.filter((c) => c.id !== 'top-settings'),
        'ArrowDown'
      ),
      'tab-playback'
    );

    // Pressing ArrowRight from rightmost tab must NOT jump up to Top Bar Watch
    const tabFlatpak = settingsLayout.find((c) => c.id === 'tab-flatpak')!;
    assert.equal(
      findNextSpatialCandidate(
        tabFlatpak.rect,
        settingsLayout.filter((c) => c.id !== 'tab-flatpak'),
        'ArrowRight'
      ),
      null
    );

    // Pressing ArrowRight from rightmost segmented option must NOT jump 256px up to Fedora Flatpak tab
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

    // Left from leftmost hero CTA must return null (allowing zone exit to Sidebar), NOT jump down to chip-wow
    assert.equal(
      findNextSpatialCandidate(
        heroAndChips[0].rect,
        heroAndChips.filter((c) => c.id !== 'hero-watch'),
        'ArrowLeft'
      ),
      null
    );

    // Right from rightmost chip on row 1 must return null, NOT jump up to hero-pin
    assert.equal(
      findNextSpatialCandidate(
        heroAndChips[3].rect,
        heroAndChips.filter((c) => c.id !== 'chip-gta'),
        'ArrowRight'
      ),
      null
    );

    // Right from sole chip on row 2 must return null, NOT jump up to row 1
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

    // Pressing ArrowLeft from row 2 or row 3 must return null (returning cleanly to Settings rail), not jump up to row 1
    const prevOn = settingsRows.find((c) => c.id === 'prev-on')!;
    assert.equal(
      findNextSpatialCandidate(
        prevOn.rect,
        settingsRows.filter((c) => c.id !== 'prev-on'),
        'ArrowLeft'
      ),
      null
    );

    // Pressing ArrowUp from far-left Followed card must NOT leap 760px sideways to Refresh Live Status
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
      // Header row with tall logo/button + shorter right button aligned near bottom of header
      { id: 'row1-left', rect: rect(60, 20, 120, 44) },
      { id: 'row1-right-offset', rect: rect(240, 34, 90, 32) },
      // Row 2 directly below row1-left
      { id: 'row2-left', rect: rect(60, 96, 140, 42) },
      // Sidebar rows with [Watch] [Pin]
      { id: 'side-0-watch', rect: rect(20, 200, 170, 52) },
      { id: 'side-0-pin', rect: rect(196, 210, 32, 32) },
      { id: 'side-1-watch', rect: rect(20, 260, 170, 52) },
      { id: 'side-1-pin', rect: rect(196, 270, 32, 32) },
      // Adjacent main grid card close on X, slightly offset vertically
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

describe('cycleTabOrder', () => {
  it('wraps around forward and backward cleanly for LB/RB controller bumpers across 5 tabs starting with Followed', () => {
    const tabs = ['followed', 'browse', 'search', 'login', 'settings'] as const;
    assert.equal(cycleTabOrder(tabs, 'followed', 1), 'browse');
    assert.equal(cycleTabOrder(tabs, 'browse', 1), 'search');
    assert.equal(cycleTabOrder(tabs, 'settings', 1), 'followed');
    assert.equal(cycleTabOrder(tabs, 'followed', -1), 'settings');
  });
});

describe('resolvePlayerVerticalShortcut', () => {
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
});
