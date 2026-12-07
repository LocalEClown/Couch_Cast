import test from 'node:test';
import assert from 'node:assert/strict';
import { computeHoldProgress } from './holdAction.js';

test('computeHoldProgress', async (t) => {
  await t.test('returns 0% when elapsed is 0 or negative', () => {
    assert.deepEqual(computeHoldProgress(0, 1000), {
      progressPercent: 0,
      isComplete: false,
      remainingMs: 1000,
    });
    assert.deepEqual(computeHoldProgress(-50, 1000), {
      progressPercent: 0,
      isComplete: false,
      remainingMs: 1000,
    });
  });

  await t.test('calculates fractional progress correctly before 1 second', () => {
    const half = computeHoldProgress(500, 1000);
    assert.equal(half.progressPercent, 50);
    assert.equal(half.isComplete, false);
    assert.equal(half.remainingMs, 500);

    const quarter = computeHoldProgress(250, 1000);
    assert.equal(quarter.progressPercent, 25);
    assert.equal(quarter.isComplete, false);
    assert.equal(quarter.remainingMs, 750);
  });

  await t.test('completes exactly at 1000ms threshold and beyond', () => {
    const exact = computeHoldProgress(1000, 1000);
    assert.equal(exact.progressPercent, 100);
    assert.equal(exact.isComplete, true);
    assert.equal(exact.remainingMs, 0);

    const over = computeHoldProgress(1400, 1000);
    assert.equal(over.progressPercent, 100);
    assert.equal(over.isComplete, true);
    assert.equal(over.remainingMs, 0);
  });
});
