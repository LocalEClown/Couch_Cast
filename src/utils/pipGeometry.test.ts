import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PIP_POSITION,
  PIP_EDGE_MARGIN_PX,
  pipPixelsToRatio,
  resolvePipBounds,
  sanitizePipPosition,
  stepPipPositionByDirection,
} from './pipGeometry';

describe('pipGeometry', () => {
  it('places the PiP mini player on the bottom-left by default', () => {
    const bounds = resolvePipBounds({
      viewportWidth: 1440,
      viewportHeight: 900,
      position: null,
    });
    assert.equal(bounds.left, PIP_EDGE_MARGIN_PX);
    assert.equal(bounds.top, 900 - bounds.height - PIP_EDGE_MARGIN_PX);
    assert.ok(bounds.left + bounds.width < 1440 / 2);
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
  });
});
