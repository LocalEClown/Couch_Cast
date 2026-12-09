import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNativeUpdateSplashHtml,
  buildUpdatedQueryString,
  consumeCompletedUpdateSplash,
  injectUpdateSplashHtml,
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

test('buildNativeUpdateSplashHtml renders one minimal sanitized overlay', () => {
  const html = buildNativeUpdateSplashHtml({
    fromVersion: 'v1.0.5',
    toVersion: '1.0.6',
    phase: 'applying',
  });
  assert.equal(html.includes('Updating CouchCast'), true);
  assert.equal(html.includes('Restarting to v1.0.6…'), true);
  assert.equal(html.includes('#0B0E14'), true);

  const sanitized = buildNativeUpdateSplashHtml({
    fromVersion: '<script>x</script>',
    toVersion: '<img src=x>',
  });
  assert.equal(sanitized.includes('<script>x</script>'), false);
  assert.equal(sanitized.includes('<img src=x>'), false);
  assert.equal(sanitized.includes('Restarting to v1.0.0…'), true);
});

test('injectUpdateSplashHtml embeds window handoff payload and matching minimal boot cover', () => {
  const baseHtml =
    '<!doctype html><html><head><title>CouchCast</title></head><body><div id="root"></div></body></html>';
  const injected = injectUpdateSplashHtml(baseHtml, {
    fromVersion: 'v1.2.0',
    toVersion: 'v1.2.1',
  });
  assert.equal(injected.includes('window.__COUCHCAST_UPDATE_SPLASH__='), true);
  assert.equal(injected.includes('"fromVersion":"1.2.0"'), true);
  assert.equal(injected.includes('"toVersion":"1.2.1"'), true);
  assert.equal(injected.includes('id="cc-boot-splash"'), true);
  assert.equal(injected.includes('Restarting to v1.2.1…'), true);
});
