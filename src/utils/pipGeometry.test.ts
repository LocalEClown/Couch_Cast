import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PIP_POSITION,
  MAX_PIP_SCALE,
  MIN_PIP_SCALE,
  PIP_EDGE_MARGIN_PX,
  PIP_MINIMIZED_SIDEBAR_WIDTH_PX,
  pipPixelsToRatio,
  resolvePipBounds,
  resolvePipSidebarInsetPx,
  sanitizePipPosition,
  stepPipPositionByDirection,
  stepPipScale,
} from './pipGeometry';

describe('pipGeometry', () => {
  it('places the PiP mini player on the bottom-left by default and shifts with sidebar state', () => {
    const hiddenInset = resolvePipSidebarInsetPx(
      { showSidebar: false, minimized: false, widthPx: 280 },
      1440
    );
    const minimizedInset = resolvePipSidebarInsetPx(
      { showSidebar: true, minimized: true, widthPx: 280 },
      1440
    );
    const fullInset = resolvePipSidebarInsetPx(
      { showSidebar: true, minimized: false, widthPx: 280 },
      1440
    );

    assert.equal(hiddenInset, 0);
    assert.equal(minimizedInset, PIP_MINIMIZED_SIDEBAR_WIDTH_PX);
    assert.equal(fullInset, 280);

    const boundsHidden = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: null,
      leftInsetPx: hiddenInset,
    });
    const boundsMinimized = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: null,
      leftInsetPx: minimizedInset,
    });
    const boundsFull = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: null,
      leftInsetPx: fullInset,
    });

    assert.equal(boundsHidden.left, PIP_EDGE_MARGIN_PX);
    assert.equal(boundsMinimized.left, PIP_MINIMIZED_SIDEBAR_WIDTH_PX + PIP_EDGE_MARGIN_PX);
    assert.equal(boundsFull.left, 280 + PIP_EDGE_MARGIN_PX);
    assert.equal(boundsHidden.top, 900 - boundsHidden.height - PIP_EDGE_MARGIN_PX);
  });

  it('clamps pointer drag pixel positions within viewport margins and round-trips to normalized ratios', () => {
    const extremeRight = pipPixelsToRatio({
      leftPx: 4000,
      topPx: -200,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    assert.deepEqual(extremeRight, { xRatio: 1, yRatio: 0 });

    const mid = pipPixelsToRatio({
      leftPx: 500,
      topPx: 300,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    const bounds = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: mid,
    });
    assert.ok(Math.abs(bounds.left - 500) <= 1);
    assert.ok(Math.abs(bounds.top - 300) <= 1);
  });

  it('supports resizing PiP scale and preserves scale across directional movement', () => {
    const enlarged = stepPipScale(DEFAULT_PIP_POSITION, 0.25);
    assert.equal(enlarged.scale, 1.25);

    const moved = stepPipPositionByDirection(enlarged, 'ArrowRight', 0.2);
    assert.equal(moved.xRatio, 0.2);
    assert.equal(moved.scale, 1.25);

    const baseBounds = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: DEFAULT_PIP_POSITION,
    });
    const bigBounds = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: enlarged,
    });
    assert.ok(bigBounds.width > baseBounds.width);
    assert.ok(bigBounds.height > baseBounds.height);

    assert.equal(stepPipScale(DEFAULT_PIP_POSITION, 5).scale, MAX_PIP_SCALE);
    assert.equal(stepPipScale(DEFAULT_PIP_POSITION, -5).scale, MIN_PIP_SCALE);
  });

  it('steps cleanly with Arrow directions and sanitizes untrusted positions', () => {
    const movedUpRight = stepPipPositionByDirection(
      stepPipPositionByDirection(DEFAULT_PIP_POSITION, 'ArrowRight', 0.25),
      'ArrowUp',
      0.5
    );
    assert.equal(movedUpRight.xRatio, 0.25);
    assert.equal(movedUpRight.yRatio, 0.5);

    assert.equal(sanitizePipPosition(null), null);
    assert.equal(sanitizePipPosition({ xRatio: 'bad', yRatio: 1 }), null);
    assert.deepEqual(sanitizePipPosition({ xRatio: 2, yRatio: -1 }), { xRatio: 1, yRatio: 0 });
    assert.deepEqual(sanitizePipPosition({ xRatio: 0.5, yRatio: 0.5, scale: 1.3 }), {
      xRatio: 0.5,
      yRatio: 0.5,
      scale: 1.3,
    });
  });
});
