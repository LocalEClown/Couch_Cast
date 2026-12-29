import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTarArchive } from './tarBuilder';
import {
  buildCleanAppImageSpawnEnv,
  buildDirectLatestReleaseUrls,
  compareSemver,
  computeSha256Hex,
  DEFAULT_COUCHCAST_GITHUB_REPO,
  extractSha256FromText,
  isAllowedUpdateUrl,
  isNativeVersionCompatible,
  isNewerCommitAvailable,
  isNewerVersionAvailable,
  isValidGithubRepoSlug,
  normalizeGithubRepoSlug,
  parseAndValidateTarArchive,
  resolveAssetDownloadTarget,
  resolveBootPointerTransition,
  sanitizeAppImageRelaunchArgs,
  sanitizeTarEntryPath,
  selectReleaseBundleAssets,
  shouldSendGithubAuthForUrl,
  verifySha256Hex,
} from './appUpdater';

describe('appUpdater semver & validation helpers', () => {
  it('validates GitHub owner/repo slugs and blocks malformed slugs', () => {
    assert.equal(DEFAULT_COUCHCAST_GITHUB_REPO, 'LocalEClown/Couch_Cast');
    assert.equal(normalizeGithubRepoSlug(' couchcast/desktop '), 'couchcast/desktop');
    assert.equal(isValidGithubRepoSlug('alex-user/CouchCast_TV.app'), true);
    assert.equal(isValidGithubRepoSlug('invalid-slug'), false);
    assert.equal(isValidGithubRepoSlug('owner/../evil'), false);
    assert.equal(isValidGithubRepoSlug('https://github.com/a/b'), false);
  });

  it('strictly allowlists GitHub HTTPS update hosts', () => {
    assert.equal(isAllowedUpdateUrl('https://api.github.com/repos/a/b/releases/latest'), true);
    assert.equal(
      isAllowedUpdateUrl('https://github.com/a/b/releases/download/v1.1.0/couchcast-bundle.tar.gz'),
      true
    );
    assert.equal(
      isAllowedUpdateUrl('https://raw.githubusercontent.com/a/b/main/package.json'),
      true
    );
    assert.equal(
      isAllowedUpdateUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
      true
    );
    assert.equal(isAllowedUpdateUrl('http://github.com/a/b'), false);
    assert.equal(isAllowedUpdateUrl('https://127.0.0.1/bundle.tar.gz'), false);
    assert.equal(isAllowedUpdateUrl('https://evil.example.com/bundle.tar.gz'), false);
  });

  it('compares semantic versions, repository commits, and detects native compatibility requirements', () => {
    assert.equal(compareSemver('v1.2.0', '1.1.9'), 1);
    assert.equal(compareSemver('1.0.0', 'v1.0.0'), 0);
    assert.equal(compareSemver('1.2.0-beta.1', '1.2.0'), -1);

    assert.equal(isNewerVersionAvailable('1.0.0', 'v1.0.1'), true);
    assert.equal(isNewerVersionAvailable('1.2.0', '1.2.0'), false);
    assert.equal(isNewerVersionAvailable('1.2.0', '1.1.9'), false);

    assert.equal(
      isNewerCommitAvailable({
        currentCommitSha: 'abcdef1',
        remoteCommitSha: '1234567',
        currentVersion: '1.0.0',
        remoteVersion: '1.0.0',
      }),
      true
    );
    assert.equal(
      isNewerCommitAvailable({
        currentCommitSha: '1234567',
        remoteCommitSha: '1234567',
        currentVersion: '1.0.0',
        remoteVersion: '1.0.0',
      }),
      false
    );

    assert.equal(isNativeVersionCompatible('1.0.0', '1.0.0'), true);
    assert.equal(isNativeVersionCompatible('1.0.0', '2.0.0'), false);
  });

  it('selects release bundle assets only from allowlisted GitHub URLs', () => {
    const picked = selectReleaseBundleAssets({
      tag_name: 'v1.1.0',
      assets: [
        {
          name: 'couchcast-bundle.tar.gz',
          browser_download_url: 'https://github.com/a/b/releases/download/v1.1.0/couchcast-bundle.tar.gz',
          size: 2048,
        },
        {
          name: 'couchcast-bundle.sha256',
          browser_download_url: 'https://github.com/a/b/releases/download/v1.1.0/couchcast-bundle.sha256',
          size: 88,
        },
      ],
    });
    assert.ok(picked.bundleAsset);
    assert.ok(picked.checksumAsset);

    const untrusted = selectReleaseBundleAssets({
      assets: [
        {
          name: 'couchcast-bundle.tar.gz',
          browser_download_url: 'https://evil.example.org/couchcast-bundle.tar.gz',
        },
      ],
    });
    assert.equal(untrusted.bundleAsset, null);

    // Private GitHub Releases select API asset URL when token is configured and strip auth off S3 CDN redirects
    const privateAsset = {
      name: 'couchcast-bundle.tar.gz',
      url: 'https://api.github.com/repos/alex/couchcast/releases/assets/999',
      browser_download_url:
        'https://github.com/alex/couchcast/releases/download/v1.1.0/couchcast-bundle.tar.gz',
    };
    assert.equal(
      resolveAssetDownloadTarget(privateAsset, true),
      'https://api.github.com/repos/alex/couchcast/releases/assets/999'
    );
    assert.equal(
      resolveAssetDownloadTarget(privateAsset, false),
      'https://github.com/alex/couchcast/releases/download/v1.1.0/couchcast-bundle.tar.gz'
    );
    assert.equal(
      shouldSendGithubAuthForUrl('https://api.github.com/repos/alex/couchcast/releases/assets/999'),
      true
    );
    assert.equal(
      shouldSendGithubAuthForUrl('https://objects.githubusercontent.com/signed-s3-payload'),
      false
    );
    assert.equal(shouldSendGithubAuthForUrl('https://github.com/alex/couchcast'), false);
  });

  it('verifies SHA-256 checksums accurately', () => {
    const payload = Buffer.from('couchcast-bundle-payload');
    const hex = computeSha256Hex(payload);
    assert.equal(extractSha256FromText(`${hex}  couchcast-bundle.tar.gz\n`), hex);
    assert.equal(verifySha256Hex(payload, hex), true);
    assert.equal(verifySha256Hex(payload, '0'.repeat(64)), false);
  });
});

describe('appUpdater pure-Node USTAR extractor & rollback transitions', () => {
  it('extracts valid bundle entries cleanly and rejects path traversal or unexpected files', () => {
    const tar = createTarArchive([
      { name: 'manifest.json', content: '{"version":"1.1.0"}', mode: 0o644 },
      { name: 'dist/index.html', content: '<!doctype html>', mode: 0o644 },
      { name: 'dist/couchcast-live-watcher.mjs', content: 'export {};', mode: 0o755 },
      { name: 'flatpak/couchcast-live-watcher.mjs', content: 'export {};', mode: 0o755 },
      { name: 'api-server.cjs', content: 'console.log("ok");', mode: 0o755 },
    ]);

    const entries = parseAndValidateTarArchive(tar);
    assert.equal(entries.length, 5);
    assert.deepEqual(
      entries.map((e) => e.name),
      [
        'manifest.json',
        'dist/index.html',
        'dist/couchcast-live-watcher.mjs',
        'flatpak/couchcast-live-watcher.mjs',
        'api-server.cjs',
      ]
    );

    assert.throws(() => sanitizeTarEntryPath('../etc/passwd'));
    assert.throws(() => sanitizeTarEntryPath('/dist/index.html'));
    assert.throws(() => sanitizeTarEntryPath('random-script.sh'));
  });

  it('rejects symlinks inside tar archives', () => {
    const header = new Uint8Array(512);
    const enc = new TextEncoder();
    header.set(enc.encode('dist/link'), 0);
    header.set(enc.encode('0000777\0'), 100);
    header.set(enc.encode('0000000\0'), 124);
    for (let i = 148; i < 156; i += 1) header[i] = 0x20;
    header[156] = 0x32; // '2' symlink
    header.set(enc.encode('ustar\0'), 257);
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i];
    header.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);

    const archive = new Uint8Array(1536);
    archive.set(header, 0);
    assert.throws(() => parseAndValidateTarArchive(archive), /Unsafe tar entry type/);
  });

  it('promotes pending updates cleanly and auto-rolls back after 2 failed boot attempts', () => {
    const installed = new Set(['1.1.0', '1.2.0']);
    const firstBoot = resolveBootPointerTransition(
      {
        activeVersion: '1.1.0',
        pendingVersion: '1.2.0',
        previousVersion: null,
        bootAttempts: 0,
        repo: 'owner/couchcast',
      },
      (v) => installed.has(v)
    );
    assert.equal(firstBoot.selectedVersion, '1.2.0');
    assert.equal(firstBoot.nextState.previousVersion, '1.1.0');
    assert.equal(firstBoot.nextState.bootAttempts, 1);

    // Simulate 2 crashed boots on 1.2.0 -> automatic rollback to 1.1.0
    const rollback = resolveBootPointerTransition(
      {
        activeVersion: '1.2.0',
        pendingVersion: null,
        previousVersion: '1.1.0',
        bootAttempts: 2,
        repo: 'owner/couchcast',
      },
      (v) => installed.has(v)
    );
    assert.equal(rollback.rolledBackFrom, '1.2.0');
    assert.equal(rollback.selectedVersion, '1.1.0');
    assert.equal(rollback.nextState.bootAttempts, 1);
  });

  it('builds allowlisted direct latest release CDN URLs for rate-limit fallback', () => {
    const urls = buildDirectLatestReleaseUrls('LocalEClown/Couch_Cast');
    assert.ok(urls);
    assert.equal(
      urls.manifestUrl,
      'https://github.com/LocalEClown/Couch_Cast/releases/latest/download/couchcast-bundle.json'
    );
    assert.equal(
      urls.bundleUrl,
      'https://github.com/LocalEClown/Couch_Cast/releases/latest/download/couchcast-bundle.tar.gz'
    );
    assert.equal(isAllowedUpdateUrl(urls.manifestUrl), true);
    assert.equal(isAllowedUpdateUrl(urls.bundleUrl), true);
    assert.equal(
      isAllowedUpdateUrl('https://github-releases.githubusercontent.com/1486483497/bundle.tar.gz'),
      true
    );
    assert.equal(buildDirectLatestReleaseUrls('invalid slug'), null);
  });

  it('strips ephemeral AppImage FUSE mount paths and one-shot flags before relaunching', () => {
    const cleaned = sanitizeAppImageRelaunchArgs(
      [
        '/tmp/.mount_CouchCAb1234/usr/lib/couchcast/couchcast',
        '/tmp/.mount_CouchCAb1234/usr/lib/couchcast/resources/app',
        '--reset-data',
        '--uninstall-cleanup',
        '--update-relaunch',
        '--start-fullscreen',
      ],
      {
        appDir: '/tmp/.mount_CouchCAb1234',
        builtinDir: '/tmp/.mount_CouchCAb1234/usr/lib/couchcast/resources/app',
      }
    );
    assert.deepEqual(cleaned, ['--start-fullscreen']);

    const env = buildCleanAppImageSpawnEnv({
      HOME: '/home/couch',
      APPIMAGE: '/home/couch/CouchCast-x86_64.AppImage',
      APPDIR: '/tmp/.mount_CouchCAb1234',
      ARGV0: './CouchCast-x86_64.AppImage',
      OWD: '/home/couch',
    });
    assert.equal(env.HOME, '/home/couch');
    assert.equal(env.APPIMAGE, '/home/couch/CouchCast-x86_64.AppImage');
    assert.equal(env.APPDIR, undefined);
    assert.equal(env.ARGV0, undefined);
    assert.equal(env.OWD, undefined);
  });
});
