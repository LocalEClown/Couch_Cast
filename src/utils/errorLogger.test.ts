import test from 'node:test';
import assert from 'node:assert/strict';
import {
  logOperationError,
  normalizeErrorMessage,
  runWithErrorHandling,
} from './errorLogger';

test('normalizeErrorMessage handles Error instances, strings, and objects', () => {
  assert.equal(normalizeErrorMessage(new Error('Disk full')), 'Disk full');
  assert.equal(normalizeErrorMessage('Socket timeout'), 'Socket timeout');
  assert.equal(normalizeErrorMessage({ code: 503 }), '{"code":503}');
});

test('logOperationError logs structured entry and returns metadata', () => {
  const captured: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    captured.push(args);
  };

  try {
    const entry = logOperationError('bttv.fetchGlobal', new Error('Network offline'), {
      endpoint: '/api/bttv/global',
    });
    assert.equal(entry.operation, 'bttv.fetchGlobal');
    assert.equal(entry.message, 'Network offline');
    assert.deepEqual(entry.context, { endpoint: '/api/bttv/global' });
    assert.equal(captured.length, 1);
    assert.match(String(captured[0][0]), /\[CouchCast:bttv\.fetchGlobal\] Network offline/);
  } finally {
    console.error = originalConsoleError;
  }
});

test('runWithErrorHandling returns result on success and fallback with logging on throw', () => {
  const captured: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    captured.push(args);
  };

  try {
    const ok = runWithErrorHandling('storage.read', () => 42, 0);
    assert.equal(ok, 42);
    assert.equal(captured.length, 0);

    const fallback = runWithErrorHandling(
      'storage.parse',
      () => {
        throw new SyntaxError('Unexpected token');
      },
      ['esl_cs'],
      { key: 'couchcast.followed.v1' }
    );
    assert.deepEqual(fallback, ['esl_cs']);
    assert.equal(captured.length, 1);
    assert.match(String(captured[0][0]), /\[CouchCast:storage\.parse\] Unexpected token/);
  } finally {
    console.error = originalConsoleError;
  }
});
