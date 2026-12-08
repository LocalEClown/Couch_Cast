import { useEffect, useState } from 'react';
import { Check, Copy, Download, MousePointerClick, Terminal } from 'lucide-react';
import type { FlatpakManifestFile } from '../types/twitch';
import { logOperationError } from '../utils/errorLogger';

const QUICK_INSTALL_SNIPPET = `# From the CouchCast project folder on Fedora:
chmod +x flatpak/build-fedora-flatpak.sh
./flatpak/build-fedora-flatpak.sh
flatpak run org.couchcast.TwitchTV`;

interface LinuxArchiveStatus {
  available: boolean;
  filename: string;
  sizeBytes: number | null;
  chunkSizeBytes: number;
}

export function FlatpakView({ embedded = false }: { embedded?: boolean }) {
  const [files, setFiles] = useState<FlatpakManifestFile[]>([]);
  const [selectedName, setSelectedName] = useState<string>('org.couchcast.TwitchTV.yml');
  const [linuxStatus, setLinuxStatus] = useState<LinuxArchiveStatus>({
    available: false,
    filename: 'CouchCast-x86_64.AppImage',
    sizeBytes: null,
    chunkSizeBytes: 8 * 1024 * 1024,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [flatpakRes, linuxRes] = await Promise.all([
          fetch('/api/flatpak/files'),
          fetch('/api/linux/status'),
        ]);
        if (!flatpakRes.ok) {
          throw new Error(
            `HTTP ${flatpakRes.status}: Could not load Fedora Flatpak packaging files.`
          );
        }
        const data = await flatpakRes.json();
        const linuxData = linuxRes.ok ? await linuxRes.json().catch(() => null) : null;
        if (cancelled) return;

        const list = Array.isArray(data.files) ? (data.files as FlatpakManifestFile[]) : [];
        setFiles(list);
        if (list.length > 0) {
          setSelectedName(list[0].filename);
        }
        if (linuxData && typeof linuxData.available === 'boolean') {
          setLinuxStatus({
            available: linuxData.available,
            filename: linuxData.filename || 'CouchCast-x86_64.AppImage',
            sizeBytes: typeof linuxData.sizeBytes === 'number' ? linuxData.sizeBytes : null,
            chunkSizeBytes:
              typeof linuxData.chunkSizeBytes === 'number'
                ? linuxData.chunkSizeBytes
                : 8 * 1024 * 1024,
          });
        }
        setError(null);
      } catch (err: unknown) {
        logOperationError('flatpak.loadManifests', err);
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load Flatpak files.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const activeFile = files.find((f) => f.filename === selectedName) ?? files[0];
  const sizeLabel = linuxStatus.sizeBytes
    ? `${Math.round(linuxStatus.sizeBytes / (1024 * 1024))} MB`
    : 'AppImage';

  const handleCopy = async (id: string, text: string) => {
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API is unavailable in this browser context.');
      }
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch (err: unknown) {
      logOperationError('flatpak.copyClipboard', err, { targetId: id });
      setCopyError('Could not access clipboard automatically. Select and copy the text directly.');
    }
  };

  const handleDownloadAppImage = async () => {
    if (downloadProgress !== null || !linuxStatus.sizeBytes) return;
    setDownloadError(null);
    setDownloadProgress(0);

    try {
      const total = linuxStatus.sizeBytes;
      const chunkSize = linuxStatus.chunkSizeBytes || 8 * 1024 * 1024;
      const parts: BlobPart[] = [];

      for (let offset = 0; offset < total; offset += chunkSize) {
        const length = Math.min(chunkSize, total - offset);
        let chunkBuf: ArrayBuffer | null = null;
        let lastErr: unknown = null;

        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const resp = await fetch(
              `/api/linux/chunk?offset=${offset}&length=${length}`,
              { cache: 'no-store' }
            );
            if (!resp.ok) {
              throw new Error(`HTTP ${resp.status} fetching AppImage chunk at offset ${offset}`);
            }
            chunkBuf = await resp.arrayBuffer();
            break;
          } catch (err: unknown) {
            lastErr = err;
          }
        }

        if (!chunkBuf) {
          throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch AppImage chunk.');
        }

        parts.push(chunkBuf);
        setDownloadProgress(Math.min(100, Math.round(((offset + length) / total) * 100)));
      }

      const blob = new Blob(parts, { type: 'application/x-executable' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = linuxStatus.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err: unknown) {
      logOperationError('flatpak.downloadAppImage', err);
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to download AppImage cleanly.'
      );
    } finally {
      setDownloadProgress(null);
    }
  };

  const RootTag = embedded ? 'div' : 'main';

  return (
    <RootTag
      className={
        embedded
          ? 'space-y-8 pt-6 border-t border-white/10'
          : 'max-w-[1360px] mx-auto px-6 lg:px-10 py-10 space-y-10'
      }
    >
      {/* Header + Primary Export CTAs */}
      <section
        className={
          embedded
            ? 'flex flex-col gap-5 border-b border-white/10 pb-6'
            : 'flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-white/10 pb-8'
        }
      >
        <div className={embedded ? 'space-y-2' : 'space-y-2 max-w-2xl'}>
          <div className="text-sm font-mono text-slate-400">
            org.couchcast.TwitchTV · Fedora 41+ Workstation, Silverblue &amp; Kinoite
          </div>
          {embedded ? (
            <h2 className="text-2xl font-semibold text-white tracking-tight">
              Linux Desktop &amp; Fedora Flatpak
            </h2>
          ) : (
            <h1 className="text-3xl lg:text-4xl font-semibold text-white tracking-tight">
              Linux Desktop &amp; Fedora Flatpak
            </h1>
          )}
          <p className="text-sm lg:text-base text-slate-300">
            Download the self-contained <span className="font-mono text-slate-200">CouchCast-x86_64.AppImage</span> (single portable Electron + Vite desktop app file) or build the Fedora Flatpak package.
          </p>
        </div>

        <div className={`flex flex-wrap items-center gap-3 ${embedded ? '' : 'shrink-0'}`}>
          {linuxStatus.available && (
            <button
              type="button"
              aria-busy={downloadProgress !== null}
              onClick={() => {
                if (downloadProgress === null) void handleDownloadAppImage();
              }}
              className={`tv-focusable inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-white font-semibold text-sm whitespace-nowrap shrink-0 ${
                downloadProgress !== null ? 'opacity-75 cursor-wait' : ''
              }`}
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {downloadProgress !== null
                ? `Downloading AppImage... ${downloadProgress}%`
                : `Download AppImage (${sizeLabel})`}
            </button>
          )}

          <a
            href="/api/flatpak/bundle.tar"
            download="couchcast-fedora-flatpak.tar"
            className="tv-focusable inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-[#141923] hover:bg-white/10 border border-white/12 text-slate-100 font-medium text-sm whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Download Flatpak Files (.tar)
          </a>

          <button
            type="button"
            onClick={() => handleCopy('quick-install', QUICK_INSTALL_SNIPPET)}
            className="tv-focusable inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-[#141923] hover:bg-white/10 border border-white/12 text-slate-100 font-medium text-sm whitespace-nowrap shrink-0"
          >
            {copiedId === 'quick-install' ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                Copied Commands
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                Copy Flatpak Commands
              </>
            )}
          </button>
        </div>
      </section>

      {downloadError && (
        <p role="alert" className="text-sm text-rose-300">
          {downloadError}
        </p>
      )}

      {copyError && (
        <p role="alert" className="text-sm text-amber-300">
          {copyError}
        </p>
      )}

      {/* Ready-to-run Double-Click Instructions */}
      <section
        aria-label="Double-click Linux launch instructions"
        className="rounded-xl bg-[#141923] border border-[#7C5CFF]/35 p-6 space-y-3"
      >
        <div className="flex items-center gap-2.5">
          <MousePointerClick className="w-5 h-5 text-[#7C5CFF]" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-white">
            Extract &amp; Double-Click on Fedora (No Terminal Needed)
          </h2>
        </div>
        <p className="text-sm text-slate-300 leading-relaxed">
          <span className="font-mono text-slate-100">CouchCast-x86_64.AppImage</span> bundles the Electron desktop runtime, built Vite app, and Twitch/BTTV API server in one portable file. Right-click <strong className="text-white">CouchCast-x86_64.AppImage</strong> in Fedora Files → <strong className="text-white">Properties → Executable as Program</strong>, then double-click to launch in 10-foot TV mode (no install or terminal required).
        </p>
      </section>

      {/* Architecture & Sandbox Permissions Breakdown */}
      <section
        aria-label="Fedora Flatpak sandbox configuration"
        className="grid grid-cols-1 md:grid-cols-3 gap-6"
      >
        <div className="rounded-xl bg-[#141923] border border-white/8 p-6 space-y-2">
          <h2 className="text-base font-semibold text-white">01. Wayland &amp; PipeWire Runtime</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Built on <span className="font-mono text-slate-200">org.freedesktop.Platform 24.08</span> with native Ozone Wayland rendering, X11 fallback, and PipeWire audio routing.
          </p>
          <div className="pt-2 text-xs font-mono text-slate-400">
            --socket=wayland · --socket=pulseaudio
          </div>
        </div>

        <div className="rounded-xl bg-[#141923] border border-white/8 p-6 space-y-2">
          <h2 className="text-base font-semibold text-white">02. 1080p60 VA-API Hardware Decode</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Passes <span className="font-mono text-slate-200">--device=dri</span> and Chromium VA-API flags for smooth 1920×1080 at 60fps on AMD Radeon, Intel Iris/Arc, and NVIDIA GPUs.
          </p>
          <div className="pt-2 text-xs font-mono text-slate-400">
            --device=dri · VaapiVideoDecodeLinuxGL
          </div>
        </div>

        <div className="rounded-xl bg-[#141923] border border-white/8 p-6 space-y-2">
          <h2 className="text-base font-semibold text-white">03. 10-Foot Remote &amp; Gamepad</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Enables evdev game controllers and inhibits GNOME / KDE TV screen blanking via D-Bus while a broadcast is active.
          </p>
          <div className="pt-2 text-xs font-mono text-slate-400">
            --device=all · org.freedesktop.ScreenSaver
          </div>
        </div>
      </section>

      {/* Interactive Flatpak File Inspector */}
      <section aria-label="Flatpak manifest files" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-white">Package Source Files</h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            {files.length} files in /flatpak
          </span>
        </div>

        {loading ? (
          <div className="rounded-xl bg-[#141923] border border-white/8 p-8 text-sm text-slate-400">
            Loading Fedora Flatpak packaging files...
          </div>
        ) : error ? (
          <div role="alert" className="rounded-xl bg-[#141923] border border-rose-500/30 p-6 text-sm text-rose-300">
            {error}
          </div>
        ) : (
          <div className="rounded-xl bg-[#141923] border border-white/10 overflow-hidden">
            {/* File Tabs */}
            <div
              role="tablist"
              aria-label="Flatpak files"
              className="flex flex-wrap items-center gap-1.5 px-3 py-2.5 border-b border-white/10 bg-[#0E121B]"
            >
              {files.map((file) => {
                const active = activeFile?.filename === file.filename;
                return (
                  <button
                    key={file.filename}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedName(file.filename)}
                    className={`tv-focusable px-3.5 py-2 text-xs font-mono rounded-lg border whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-[#7C5CFF] text-white bg-[#141923]'
                        : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    {file.filename}
                  </button>
                );
              })}
            </div>

            {activeFile && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-white/8 bg-[#141923]">
                  <p className="text-sm text-slate-300">{activeFile.description}</p>
                  <button
                    type="button"
                    onClick={() => handleCopy(activeFile.filename, activeFile.content)}
                    className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/12 text-xs font-medium text-white whitespace-nowrap shrink-0"
                  >
                    {copiedId === activeFile.filename ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        Copy File
                      </>
                    )}
                  </button>
                </div>

                <pre className="p-5 overflow-x-auto tv-scroll text-xs lg:text-[13px] leading-relaxed font-mono text-slate-200 bg-[#0B0E14] max-h-[420px]">
                  <code>{activeFile.content}</code>
                </pre>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Fedora Build Commands */}
      <section
        aria-label="Fedora build instructions"
        className="rounded-xl bg-[#141923] border border-white/8 p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <Terminal className="w-5 h-5 text-[#7C5CFF]" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-white">Build &amp; Install Flatpak on Fedora Linux</h2>
        </div>

        <p className="text-sm text-slate-300">
          On Fedora Workstation 41+, run the included builder script from the downloaded CouchCast project folder. The Flatpak manifest builds <span className="font-mono text-slate-200">dist/</span> and bundles the server inside the Freedesktop Node 22 SDK automatically. On Silverblue or Kinoite, run inside <span className="font-mono text-slate-200">toolbox enter</span>.
        </p>

        <pre className="p-4 rounded-lg bg-[#0B0E14] border border-white/8 overflow-x-auto tv-scroll font-mono text-xs lg:text-sm text-slate-200 leading-relaxed">
          <code>{QUICK_INSTALL_SNIPPET}</code>
        </pre>
      </section>
    </RootTag>
  );
}
