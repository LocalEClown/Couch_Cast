import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUpdatedQueryString,
  consumeCompletedUpdateSplash,
  sanitizeSplashVersion,
} from './updateSplash.ts';

test('sanitizeSplashVersion strips leading v and rejects unsafe characters', () => {
  assert.equal(sanitizeSplashVersion('v1.2.3'), '1.2.3');
  assert.equal(sanitizeSplashVersion('1.4.0-beta.2'), '1.4.0-beta.2');
  assert.equal(sanitizeSplashVersion('<script>alert(1)</script>', '1.0.0'), '1.0.0');
  assert.equal(sanitizeSplashVersion('', '1.0.5'), '1.0.5');
});

test('buildUpdatedQueryString encodes clean source and target versions', () => {
  assert.equal(
    buildUpdatedQueryString('v1.0.5', '1.0.6'),
    '?updatedFrom=1.0.5&updatedTo=1.0.6'
  );
});

test('consumeCompletedUpdateSplash returns null cleanly in non-DOM Node environment', () => {
  assert.equal(consumeCompletedUpdateSplash(), null);
});
