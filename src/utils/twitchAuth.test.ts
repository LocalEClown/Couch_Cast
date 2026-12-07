import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPopupCallbackHtml,
  generatePkcePair,
  isAllowedAppOrigin,
  parseCookieHeader,
  resolveDesktopEnvCandidates,
  resolveTwitchRedirectUri,
  validateTwitchClientId,
} from './twitchAuth.ts';

describe('validateTwitchClientId', () => {
  it('accepts standard alphanumeric Twitch client IDs', () => {
    const res = validateTwitchClientId('gp762nuuoqcoxypju8c569th9wz7q5');
    assert.equal(res.valid, true);
    assert.equal(res.clientId, 'gp762nuuoqcoxypju8c569th9wz7q5');
  });

  it('rejects empty, short, or malformed client IDs', () => {
    assert.equal(validateTwitchClientId('').valid, false);
    assert.equal(validateTwitchClientId('abc123').valid, false);
    assert.equal(validateTwitchClientId('invalid_chars!@#1234567890').valid, false);
  });
});

describe('generatePkcePair', () => {
  it('produces base64url verifier and distinct S256 challenge', () => {
    const pair = generatePkcePair();
    assert.ok(pair.codeVerifier.length >= 40);
    assert.ok(pair.codeChallenge.length >= 40);
    assert.notEqual(pair.codeVerifier, pair.codeChallenge);
    assert.match(pair.codeChallenge, /^[A-Za-z0-9_-]+$/);
  });
});

describe('resolveTwitchRedirectUri', () => {
  it('prefers valid APP_URL environment variable', () => {
    const uri = resolveTwitchRedirectUri(
      'https://ais-dev-example.us-east1.run.app/',
      'http://localhost:3000'
    );
    assert.equal(uri, 'https://ais-dev-example.us-east1.run.app/auth/twitch/callback');
  });

  it('falls back to allowed clientOrigin when APP_URL is placeholder', () => {
    const uri = resolveTwitchRedirectUri('MY_APP_URL', 'https://ais-pre-demo.us-east1.run.app');
    assert.equal(uri, 'https://ais-pre-demo.us-east1.run.app/auth/twitch/callback');
  });

  it('rejects untrusted origins and falls back to localhost', () => {
    assert.equal(isAllowedAppOrigin('https://evil.example.com'), false);
    const uri = resolveTwitchRedirectUri('', 'https://evil.example.com');
    assert.equal(uri, 'http://localhost:3000/auth/twitch/callback');
  });
});

describe('parseCookieHeader', () => {
  it('extracts cookie key-value pairs cleanly', () => {
    const parsed = parseCookieHeader('foo=bar; couchcast_sid=abc123def; other=hello%20world');
    assert.equal(parsed.couchcast_sid, 'abc123def');
    assert.equal(parsed.other, 'hello world');
  });
});

describe('buildPopupCallbackHtml', () => {
  it('escapes HTML and script injection payloads safely', () => {
    const html = buildPopupCallbackHtml({
      type: 'COUCHCAST_TWITCH_AUTH_ERROR',
      error: '</script><img src=x onerror=alert(1)>',
    });
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('</script><img'), false);
    assert.ok(html.includes('&lt;/script&gt;&lt;img'));
    assert.ok(html.includes('\\u003c/script\\u003e'));
    assert.ok(html.includes('window.location.origin'));
    assert.equal(html.includes("postMessage(msg, '*')"), false);
  });
});

describe('resolveDesktopEnvCandidates', () => {
  it('preserves AppImage resources/app/.env and Flatpak /app/couchcast/.env even when running an updated override bundle', () => {
    const candidates = resolveDesktopEnvCandidates({
      cwd: '/home/user',
      appImagePath: '/home/user/Downloads/CouchCast-x86_64.AppImage',
      xdgConfigHome: '/home/user/.config',
      homeDir: '/home/user',
      moduleDir: '/home/user/.config/couchcast/updates/versions/1.0.5',
      extraAppDir: '/home/user/.config/couchcast/updates/versions/1.0.5',
      builtinAppDir: '/tmp/.mount_CouchCast/usr/lib/couchcast/resources/app',
      flatpakDir: '/tmp/.mount_CouchCast/usr/lib/couchcast/resources/app/flatpak',
      resourcesPath: '/tmp/.mount_CouchCast/usr/lib/couchcast/resources',
    });

    assert.ok(
      candidates.includes('/tmp/.mount_CouchCast/usr/lib/couchcast/resources/app/.env')
    );
    assert.ok(candidates.includes('/home/user/.config/couchcast/.env'));
    assert.ok(candidates.includes('/app/couchcast/.env'));
    assert.equal(new Set(candidates).size, candidates.length);
  });
});
