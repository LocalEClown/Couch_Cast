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

  it('moves laterally between 2 columns without jumping up within the same column', () => {
    const twoCol: Array<SpatialCandidate<string>> = [
      { id: 'col1-input', rect: rect(73, 394, 480, 48) },
      { id: 'col1-submit', rect: rect(73, 468, 160, 48) },
      { id: 'col2-qr-btn', rect: rect(690, 560, 210, 48) },
    ];

    const submit = twoCol[1];
    assert.equal(
      findNextSpatialCandidate(
        submit.rect,
        twoCol.filter((c) => c.id !== 'col1-submit'),
        'ArrowRight'
      ),
      'col2-qr-btn'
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
  it('enters Main from Sidebar smoothly even across large vertical gaps and picks the closest aligned item', () => {
    const sidebarTop = rect(20, 140, 180, 44);
    const mainItems: Array<SpatialCandidate<string>> = [
      { id: 'main-watch', rect: rect(340, 480, 110, 42) },
      { id: 'main-pin', rect: rect(520, 480, 70, 42) },
      { id: 'main-card2', rect: rect(340, 820, 110, 42) },
    ];
    assert.equal(findCrossZoneCandidate(sidebarTop, mainItems, 'ArrowRight'), 'main-watch');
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
