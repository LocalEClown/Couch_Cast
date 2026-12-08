export type UpdateSplashPhase = 'downloading' | 'applying' | 'complete';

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
 * Consumes a completed update splash handoff from Electron's pre-mount handoff global,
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
 * Generates a self-contained HTML page for the Electron topmost splash BrowserWindow
 * so the animated CouchCast update splash remains visibly locked over any reload or relaunch.
 */
export function buildNativeUpdateSplashHtml(opts: {
  fromVersion: string;
  toVersion: string;
  phase?: 'applying' | 'complete';
}): string {
  const fromVersion = sanitizeSplashVersion(opts.fromVersion);
  const toVersion = sanitizeSplashVersion(opts.toVersion, fromVersion);
  const isComplete = opts.phase === 'complete';
  const headline = isComplete ? 'CouchCast Updated' : 'Updating CouchCast';
  const subtitle = isComplete
    ? `Now running CouchCast v${toVersion}.`
    : `Applying v${toVersion} — launching updated CouchCast...`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${headline}</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0B0E14;color:#F1F5F9;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;user-select:none}
  .wrap{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#0B0E14}
  .glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at 50% 42%,rgba(124,92,255,0.22),rgba(11,14,20,0) 58%)}
  .card{position:relative;z-index:1;width:100%;max-width:512px;padding:40px 32px;display:flex;flex-direction:column;align-items:center;text-align:center}
  .emblem{position:relative;width:112px;height:112px;display:flex;align-items:center;justify-content:center;margin-bottom:32px}
  .ring-outer{position:absolute;inset:0;width:100%;height:100%;animation:spin 1.8s linear infinite}
  .ring-inner{position:absolute;inset:8px;width:calc(100% - 16px);height:calc(100% - 16px);animation:spin-rev 2.8s linear infinite}
  .core{width:64px;height:64px;border-radius:16px;background:#141923;border:1px solid rgba(124,92,255,0.45);display:flex;align-items:center;justify-content:center;color:#A78BFA;animation:pulse 2.2s ease-in-out infinite}
  h1{margin:0;font-size:28px;font-weight:700;letter-spacing:-0.02em;color:#fff}
  p{margin:8px 0 0;font-size:14px;color:#CBD5E1}
  .ver{margin-top:20px;display:inline-flex;align-items:center;gap:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;color:#94A3B8}
  .ver .to{color:#fff;font-weight:600}
  .ver .arrow{color:#A78BFA}
  .track{margin-top:24px;width:100%;max-width:384px;height:6px;border-radius:999px;background:rgba(255,255,255,0.1);overflow:hidden}
  .sweep{height:100%;width:40%;border-radius:999px;background:linear-gradient(90deg,#7C5CFF,#A78BFA,#7C5CFF);animation:sweep 1.35s cubic-bezier(0.4,0,0.2,1) infinite}
  .steps{margin:24px 0 0;padding:0;list-style:none;display:flex;align-items:center;justify-content:center;gap:20px;font-size:12px;font-weight:500}
  .step{display:flex;align-items:center;gap:6px;color:#64748B}
  .step.done{color:#6EE7B7}
  .step.curr{color:#fff}
  .dot{width:6px;height:6px;border-radius:999px;background:#334155}
  .step.done .dot{background:#34D399}
  .step.curr .dot{background:#7C5CFF}
  @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
  @keyframes spin-rev{from{transform:rotate(360deg)}to{transform:rotate(0deg)}}
  @keyframes pulse{0%,100%{transform:scale(1);opacity:.96}50%{transform:scale(1.04);opacity:1}}
  @keyframes sweep{0%{transform:translateX(-110%)}100%{transform:translateX(270%)}}
</style>
</head>
<body>
  <div class="wrap">
    <div class="glow"></div>
    <div class="card">
      <div class="emblem">
        <svg class="ring-outer" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="54" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="3" />
          <circle cx="60" cy="60" r="54" fill="none" stroke="#7C5CFF" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="110 230" />
        </svg>
        <svg class="ring-inner" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(167,139,250,0.55)" stroke-width="2" stroke-linecap="round" stroke-dasharray="48 280" />
        </svg>
        <div class="core">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect width="20" height="15" x="2" y="7" rx="2" ry="2"></rect>
            <polyline points="17 2 12 7 7 2"></polyline>
          </svg>
        </div>
      </div>
      <h1>${headline}</h1>
      <p>${subtitle}</p>
      <div class="ver"><span>v${fromVersion}</span><span class="arrow">→</span><span class="to">v${toVersion}</span></div>
      <div class="track"><div class="sweep"></div></div>
      <ol class="steps">
        <li class="step done"><span class="dot"></span><span>Download &amp; Verify</span></li>
        <li class="step ${isComplete ? 'done' : 'curr'}"><span class="dot"></span><span>Apply Update</span></li>
        <li class="step ${isComplete ? 'done' : ''}"><span class="dot"></span><span>Ready</span></li>
      </ol>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Injects the pre-React splash state and an instant frame-0 splash cover into index.html
 * when Electron boots from an update handoff so the newly opened window never flashes the main UI.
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

  const headScript = `<script>window.__COUCHCAST_UPDATE_SPLASH__=${scriptPayload};</script>`;
  const bootOverlay = `<div id="cc-boot-splash" style="position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#0B0E14;color:#F1F5F9;font-family:system-ui,-apple-system,sans-serif;user-select:none"><div style="text-align:center;padding:32px"><div style="width:64px;height:64px;margin:0 auto 24px;border-radius:16px;background:rgba(16,185,129,0.18);border:1px solid rgba(52,211,153,0.5);display:flex;align-items:center;justify-content:center;color:#6EE7B7"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path></svg></div><div style="font-size:28px;font-weight:700;color:#fff">CouchCast Updated</div><div style="margin-top:8px;font-size:14px;color:#CBD5E1">Now running CouchCast v${toVersion}.</div><div style="margin-top:16px;font-family:monospace;font-size:13px;color:#94A3B8">v${fromVersion} <span style="color:#A78BFA">→</span> <span style="color:#6EE7B7;font-weight:600">v${toVersion}</span></div></div></div>`;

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
