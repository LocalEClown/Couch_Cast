import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOsdClearanceToOverlayBox,
  clampOverlayBox,
  hasCustomOverlayGeometry,
  isTopRightOverlayCollision,
  MAX_OVERLAY_HEIGHT_PCT,
  MAX_OVERLAY_WIDTH_PCT,
  MIN_OVERLAY_HEIGHT_PCT,
  MIN_OVERLAY_WIDTH_PCT,
  moveOverlayBox,
  resizeOverlayBox,
  stepOverlayBoxByDirection,
} from './chatOverlayGeometry.ts';
import { DEFAULT_CHAT_SETTINGS } from './localAccountStorage.ts';

describe('chatOverlayGeometry', () => {
  it('clamps overlay coordinates and dimensions inside viewport margins', () => {
    const clamped = clampOverlayBox({
      xPercent: 95,
      yPercent: 95,
      widthPercent: 90,
      heightPercent: 120,
    });
    assert.equal(clamped.widthPercent, MAX_OVERLAY_WIDTH_PCT);
    assert.equal(clamped.heightPercent, MAX_OVERLAY_HEIGHT_PCT);
    assert.ok(clamped.xPercent + clamped.widthPercent <= 98.6);
    assert.ok(clamped.yPercent + clamped.heightPercent <= 98.6);

    const tooSmall = clampOverlayBox({
      xPercent: -20,
      yPercent: -10,
      widthPercent: 5,
      heightPercent: 5,
    });
    assert.equal(tooSmall.widthPercent, MIN_OVERLAY_WIDTH_PCT);
    assert.ok(MIN_OVERLAY_WIDTH_PCT <= 14);
    assert.equal(
      clampOverlayBox({ xPercent: 80, yPercent: 5, widthPercent: 15, heightPercent: 80 }).widthPercent,
      15
    );
    assert.equal(tooSmall.heightPercent, MIN_OVERLAY_HEIGHT_PCT);
    assert.equal(tooSmall.xPercent, 1.5);
    assert.equal(tooSmall.yPercent, 1.5);
  });

  it('moves overlay cleanly in all 4 directions without leaving viewport', () => {
    const start = { xPercent: 70, yPercent: 4, widthPercent: 28, heightPercent: 80 };
    const movedLeft = stepOverlayBoxByDirection(start, 'ArrowLeft', 'move');
    assert.ok(movedLeft.xPercent < start.xPercent);

    const movedDown = moveOverlayBox(movedLeft, 0, 50);
    assert.ok(movedDown.yPercent + movedDown.heightPercent <= 98.6);
  });

  it('expands width and height cleanly even when anchored near right/bottom edges', () => {
    const start = { xPercent: 70.5, yPercent: 10, widthPercent: 28, heightPercent: 84 };
    const wider = resizeOverlayBox(start, 10, 0);
    assert.equal(wider.widthPercent, 38);
    assert.ok(wider.xPercent < start.xPercent);
    assert.ok(wider.xPercent + wider.widthPercent <= 98.6);

    const taller = resizeOverlayBox(start, 0, 10);
    assert.equal(taller.heightPercent, 94);
    assert.ok(taller.yPercent + taller.heightPercent <= 98.6);
  });

  it('detects custom geometry and top-right OSD overlap accurately', () => {
    assert.equal(hasCustomOverlayGeometry(DEFAULT_CHAT_SETTINGS), false);
    assert.equal(isTopRightOverlayCollision(DEFAULT_CHAT_SETTINGS), true);

    assert.equal(
      isTopRightOverlayCollision({
        ...DEFAULT_CHAT_SETTINGS,
        overlayXPercent: 4,
        overlayYPercent: 20,
        overlayHeightPercent: 60,
        widthPercent: 30,
      }),
      false
    );
  });

  it('shortens custom box height when lower OSD bar shows and restores full height when hidden', () => {
    const fullBox = { xPercent: 70, yPercent: 2, widthPercent: 28, heightPercent: 95 };
    const shortened = applyOsdClearanceToOverlayBox(fullBox, true, 1000, 100);
    assert.equal(shortened.yPercent, 2);
    assert.equal(shortened.heightPercent, 88);

    const restored = applyOsdClearanceToOverlayBox(fullBox, false, 1000, 100);
    assert.equal(restored.heightPercent, 95);
  });
});
