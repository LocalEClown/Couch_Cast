import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampChatDelaySeconds,
  formatChatDelayLabel,
  partitionDueChatEntries,
} from './chatDelayQueue.ts';

describe('chatDelayQueue', () => {
  it('clamps chat delay seconds to 0-30s in 0.5s increments', () => {
    assert.equal(clampChatDelaySeconds(-5), 0);
    assert.equal(clampChatDelaySeconds('invalid'), 0);
    assert.equal(clampChatDelaySeconds(2.3), 2.5);
    assert.equal(clampChatDelaySeconds(2.2), 2);
    assert.equal(clampChatDelaySeconds(45), 30);
    assert.equal(formatChatDelayLabel(0), '0s (Live)');
    assert.equal(formatChatDelayLabel(3), '+3s');
    assert.equal(formatChatDelayLabel(3.5), '+3.5s');
  });

  it('holds incoming messages until delay elapses and flushes immediately when delay resets to 0', () => {
    const queue = [
      { item: 'msg-1', receivedAtMs: 1000 },
      { item: 'msg-2', receivedAtMs: 2500 },
      { item: 'msg-3', receivedAtMs: 4200 },
    ];

    // At t=3500 with 2s delay: msg-1 (due at 3000) releases, msg-2 (4500) & msg-3 (6200) wait
    const step1 = partitionDueChatEntries(queue, 3500, 2);
    assert.deepEqual(step1.due, ['msg-1']);
    assert.equal(step1.remaining.length, 2);
    assert.equal(step1.nextWaitMs, 1000);

    // Reducing delay to 0.5s at t=3500 immediately releases msg-2 (due at 3000) while msg-3 waits until 4700
    const step2 = partitionDueChatEntries(step1.remaining, 3500, 0.5);
    assert.deepEqual(step2.due, ['msg-2']);
    assert.equal(step2.remaining.length, 1);
    assert.equal(step2.nextWaitMs, 1200);

    // Resetting delay to 0 flushes all remaining queued messages immediately
    const flushed = partitionDueChatEntries(step2.remaining, 3500, 0);
    assert.deepEqual(flushed.due, ['msg-3']);
    assert.equal(flushed.remaining.length, 0);
    assert.equal(flushed.nextWaitMs, null);
  });
});
