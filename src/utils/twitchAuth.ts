import crypto from 'node:crypto';
import path from 'node:path';

const TWITCH_CLIENT_ID_RE = /^[a-z0-9]{15,40}$/i;
const TWITCH_CALLBACK_PATH = '/auth/twitch/callback';

export const TWITCH_OAUTH_SCOPES = ['user:read:follows', 'chat:read', 'chat:edit'] as const;

export interface DesktopEnvLookupOptions {
  cwd?: string;
  appImagePath?: string;
  xdgConfigHome?: string;
  homeDir?: string;
  moduleDir?: string;
  extraAppDir?: string;
  builtinAppDir?: string;
  flatpakDir?: string;
  resourcesPath?: string;
}

export function resolveDesktopEnvCandidates(opts: DesktopEnvLookupOptions): string[] {
  const xdgConfig = opts.xdgConfigHome || (opts.homeDir ? path.join(opts.homeDir, '.config') : '');
  const dirs = [
    opts.cwd || '',
    opts.appImagePath ? path.dirname(opts.appImagePath) : '',
    xdgConfig ? path.join(xdgConfig, 'couchcast') : '',
    opts.moduleDir || '',
    opts.moduleDir ? path.resolve(opts.moduleDir, '..') : '',
    opts.extraAppDir || '',
    opts.builtinAppDir || '',
    opts.flatpakDir ? path.dirname(opts.flatpakDir) : '',
    opts.resourcesPath ? path.join(opts.resourcesPath, 'app') : '',
    '/app/couchcast',
  ];

  const seen = new Set<string>();
  const results: string[] = [];
  const pushFile = (filePath: string) => {
    if (!filePath || seen.has(filePath)) return;
    seen.add(filePath);
    results.push(filePath);
  };

  for (const dir of dirs) {
    if (dir) {
      pushFile(path.join(dir, '.env'));
    }
  }
  if (opts.homeDir) {
    pushFile(path.join(opts.homeDir, '.couchcast.env'));
  }

  return results;
}

export function validateTwitchClientId(input: unknown): {
  valid: boolean;
  clientId: string;
  error?: string;
} {
  if (typeof input !== 'string') {
    return { valid: false, clientId: '', error: 'Enter a valid Twitch Client ID.' };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, clientId: '', error: 'Twitch Client ID cannot be empty.' };
  }
  if (!TWITCH_CLIENT_ID_RE.test(trimmed)) {
    return {
      valid: false,
      clientId: '',
      error: 'Twitch Client IDs are 15–40 alphanumeric characters from dev.twitch.tv.',
    };
  }
  return { valid: true, clientId: trimmed };
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function isAllowedAppOrigin(rawOrigin: string): boolean {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app');
  } catch {
    return false;
  }
}

export function resolveTwitchRedirectUri(envAppUrl?: string, clientOrigin?: string): string {
  const trimmedEnv = (envAppUrl || '').trim().replace(/\/+$/, '');
  if (trimmedEnv && /^https?:\/\//i.test(trimmedEnv) && !trimmedEnv.includes('MY_APP_URL')) {
    try {
      const parsed = new URL(trimmedEnv);
      return `${parsed.origin}${TWITCH_CALLBACK_PATH}`;
    } catch {
      // fall through
    }
  }

  const trimmedOrigin = (clientOrigin || '').trim().replace(/\/+$/, '');
  if (trimmedOrigin && isAllowedAppOrigin(trimmedOrigin)) {
    const parsed = new URL(trimmedOrigin);
    return `${parsed.origin}${TWITCH_CALLBACK_PATH}`;
  }

  return `http://localhost:3000${TWITCH_CALLBACK_PATH}`;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function serializeScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPopupCallbackHtml(payload: {
  type: 'COUCHCAST_TWITCH_AUTH_SUCCESS' | 'COUCHCAST_TWITCH_AUTH_ERROR';
  sessionToken?: string;
  error?: string;
}): string {
  const safeJson = serializeScriptJson(payload);
  const heading =
    payload.type === 'COUCHCAST_TWITCH_AUTH_SUCCESS'
      ? 'Twitch account connected'
      : 'Twitch sign-in did not complete';
  const detail =
    payload.type === 'COUCHCAST_TWITCH_AUTH_SUCCESS'
      ? 'Returning to CouchCast. You can close this window if it does not close automatically.'
      : payload.error || 'Authorization was cancelled or rejected.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CouchCast — Twitch Sign-In</title>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0B0E14; color: #F1F5F9; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
      .card { max-width: 420px; background: #141923; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 24px; text-align: center; }
      h1 { margin: 0 0 8px; font-size: 18px; }
      p { margin: 0; font-size: 14px; color: #CBD5E1; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(heading)}</h1>
      <p>${escapeHtml(detail)}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && typeof window.opener.postMessage === 'function') {
            var targetOrigin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
            window.opener.postMessage(msg, targetOrigin);
            window.close();
            return;
          }
        } catch (e) {}
      })();
    </script>
  </body>
</html>`;
}
