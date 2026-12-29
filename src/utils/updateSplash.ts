export type UpdateSplashPhase = 'applying' | 'complete';

export interface UpdateSplashState {
  phase: UpdateSplashPhase;
  fromVersion: string;
  toVersion: string;
  fromServerHandoff?: boolean;
}

const SESSION_STORAGE_KEY = 'couchcast.updateSplash.complete';
const VERSION_RE = /^[0-9A-Za-z._-]{1,32}$/;

declare global {
  interface Window {
    __COUCHCAST_UPDATE_SPLASH__?: {
      phase?: string;
      fromVersion?: string;
      toVersion?: string;
    };
  }
}

export function sanitizeSplashVersion(raw: string | null | undefined, fallback = '1.0.0'): string {
  const cleaned = (raw ?? '').trim().replace(/^v/i, '');
  if (!cleaned || !VERSION_RE.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

export function buildUpdatedQueryString(fromVersion: string, toVersion: string): string {
  const from = sanitizeSplashVersion(fromVersion);
  const to = sanitizeSplashVersion(toVersion, from);
  const params = new URLSearchParams();
  params.set('updatedFrom', from);
  params.set('updatedTo', to);
  return `?${params.toString()}`;
}

export function persistCompletedUpdateSplash(fromVersion: string, toVersion: string): void {
  if (typeof window === 'undefined') return;
  try {
    const payload = JSON.stringify({
      fromVersion: sanitizeSplashVersion(fromVersion),
      toVersion: sanitizeSplashVersion(toVersion, fromVersion),
      at: Date.now(),
    });
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, payload);
  } catch {
    // ignore storage failures
  }
}

export function removeBootSplashElement(): void {
  if (typeof document === 'undefined') return;
  try {
    document.getElementById('cc-boot-splash')?.remove();
  } catch {
    // ignore DOM cleanup errors
  }
}

/**
 * Consumes an active update overlay handoff from Electron's pre-mount handoff global,
 * URL query params, or sessionStorage and strips transient query params cleanly.
 */
export function consumeCompletedUpdateSplash(): UpdateSplashState | null {
  if (typeof window === 'undefined') return null;

  try {
    const injected = window.__COUCHCAST_UPDATE_SPLASH__;
    if (injected && typeof injected.toVersion === 'string') {
      delete window.__COUCHCAST_UPDATE_SPLASH__;
      const toVersion = sanitizeSplashVersion(injected.toVersion);
      const fromVersion = sanitizeSplashVersion(injected.fromVersion, toVersion);
      try {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      return {
        phase: 'complete',
        fromVersion,
        toVersion,
        fromServerHandoff: true,
      };
    }
  } catch {
    // ignore global handoff read errors
  }

  try {
    const url = new URL(window.location.href);
    const qTo = url.searchParams.get('updatedTo');
    const qFrom = url.searchParams.get('updatedFrom');
    if (qTo) {
      const toVersion = sanitizeSplashVersion(qTo);
      const fromVersion = sanitizeSplashVersion(qFrom, toVersion);
      url.searchParams.delete('updatedTo');
      url.searchParams.delete('updatedFrom');
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl || '/');
      try {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      return {
        phase: 'complete',
        fromVersion,
        toVersion,
        fromServerHandoff: true,
      };
    }
  } catch {
    // ignore URL parse errors
  }

  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    const parsed = JSON.parse(raw) as {
      fromVersion?: string;
      toVersion?: string;
      at?: number;
    };
    if (!parsed || typeof parsed.toVersion !== 'string') return null;
    if (typeof parsed.at === 'number' && Date.now() - parsed.at > 60_000) {
      return null;
    }
    const toVersion = sanitizeSplashVersion(parsed.toVersion);
    const fromVersion = sanitizeSplashVersion(parsed.fromVersion, toVersion);
    return {
      phase: 'complete',
      fromVersion,
      toVersion,
    };
  } catch {
    return null;
  }
}

/**
 * Generates the single minimal self-contained HTML overlay used by Electron's
 * topmost splash window so the screen stays identical while the app closes and reboots.
 */
export function buildNativeUpdateSplashHtml(opts: {
  fromVersion: string;
  toVersion: string;
  phase?: UpdateSplashPhase;
}): string {
  const fromVersion = sanitizeSplashVersion(opts.fromVersion);
  const toVersion = sanitizeSplashVersion(opts.toVersion, fromVersion);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Updating CouchCast</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:#0B0E14;color:#F1F5F9;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;user-select:none}
  .wrap{position:fixed;inset:0;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0E14;padding:32px}
  .card{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;width:100%;max-width:480px;margin:0 auto}
  .spinner{width:40px;height:40px;flex-shrink:0;border-radius:9999px;border:3px solid rgba(255,255,255,0.12);border-top-color:#7C5CFF;animation:spin 0.9s linear infinite}
  h1{margin:20px 0 0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.01em;color:#FFFFFF;text-align:center;white-space:nowrap}
  p{margin:6px 0 0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:20px;font-weight:400;letter-spacing:0;color:#94A3B8;text-align:center;white-space:nowrap}
  @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="spinner" aria-hidden="true"></div>
      <h1>Updating CouchCast</h1>
      <p>Restarting to v${toVersion}…</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Injects the pre-React handoff state and the same minimal frame-0 overlay into index.html
 * when Electron boots after an update restart so there is zero visual jump before closing.
 */
export function injectUpdateSplashHtml(
  html: string,
  payload: { fromVersion: string; toVersion: string }
): string {
  const fromVersion = sanitizeSplashVersion(payload.fromVersion);
  const toVersion = sanitizeSplashVersion(payload.toVersion, fromVersion);
  const scriptPayload = JSON.stringify({
    phase: 'complete',
    fromVersion,
    toVersion,
  });

  const headScript = `<style id="cc-boot-splash-style">@keyframes cc-boot-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}#cc-boot-splash,#cc-boot-splash *{box-sizing:border-box}#cc-boot-splash{position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;display:flex;align-items:center;justify-content:center;background:#0B0E14;color:#F1F5F9;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;user-select:none;padding:32px;overflow:hidden}</style><script>window.__COUCHCAST_UPDATE_SPLASH__=${scriptPayload};</script>`;
  const bootOverlay = `<div id="cc-boot-splash"><div style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;width:100%;max-width:480px;margin:0 auto"><div style="width:40px;height:40px;flex-shrink:0;border-radius:9999px;border:3px solid rgba(255,255,255,0.12);border-top-color:#7C5CFF;animation:cc-boot-spin 0.9s linear infinite"></div><div style="margin:20px 0 0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.01em;color:#FFFFFF;text-align:center;white-space:nowrap">Updating CouchCast</div><div style="margin:6px 0 0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:20px;font-weight:400;letter-spacing:0;color:#94A3B8;text-align:center;white-space:nowrap">Restarting to v${toVersion}…</div></div></div>`;

  let out = html;
  if (out.includes('</head>')) {
    out = out.replace('</head>', `${headScript}\n  </head>`);
  } else {
    out = `${headScript}${out}`;
  }

  if (out.includes('<div id="root"></div>')) {
    out = out.replace('<div id="root"></div>', `<div id="root"></div>\n    ${bootOverlay}`);
  } else if (out.includes('</body>')) {
    out = out.replace('</body>', `${bootOverlay}\n  </body>`);
  }

  return out;
}
