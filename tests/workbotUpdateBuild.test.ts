import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { installerInfo, portalUpdateBuild, workBotUpdateBuild, workBotUpdateManifest } from '../scripts/workbot-update-build.mjs';
import { verifiedManifest } from '../scripts/workbot-update-publish.mjs';

const sha = '0123456789abcdef'.repeat(2) + '01234567';
const release = { WORKBOT_UPDATE_RUN: '145', GITHUB_SHA: sha };
const run = { build: 145, sha };
const version = '2026.12.25';
const asset = { sha256: 'ab'.repeat(32), bytes: 123456 };
const legacy = { ...run, version, date: '2027-01-01' };
const current = { ...legacy, ...asset };
const portalOrigin = 'https://portal.workbot.dev/workbot';
const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const portalEnv = {
  GITHUB_SHA: sha, WORKBOT_UPDATE_RUN: '2026123102',
  WORKBOT_UPDATE_PUBLIC_KEY: publicKey, WORKBOT_PUBLIC_ACCOUNT_ORIGIN: portalOrigin + '/',
};

function published(record = current) {
  const sidecar = Buffer.from(JSON.stringify(record));
  return {
    run, candidate: current, download: asset, created: true, sidecar,
    release: {
      tag_name: 'win-' + sha, draft: false, assets: [
        { name: 'WorkBot-Setup-x64.exe', state: 'uploaded', digest: 'sha256:' + asset.sha256, size: asset.bytes },
        { name: 'workbot-update.json', state: 'uploaded',
          digest: 'sha256:' + createHash('sha256').update(sidecar).digest('hex'), size: sidecar.length },
      ],
    },
  };
}

test('only releases with an explicit run number get a build identity', () => {
  expect(workBotUpdateBuild({ GITHUB_SHA: sha, GITHUB_RUN_NUMBER: '145' })).toBeNull();
  expect(workBotUpdateBuild({ ...release, WORKBOT_UPDATE_RUN: '' })).toBeNull();
  expect(workBotUpdateBuild(release)).toEqual({ build: 145, sha });
});

test('only the portal binary pins its origin and Ed25519 key, never the signing input or GitHub binary', () => {
  const identity = { build: 2026123102, sha, origin: portalOrigin, publicKey };
  expect(workBotUpdateBuild(portalEnv)).toEqual(identity);
  expect(portalUpdateBuild(portalEnv)).toEqual(identity);
  expect(workBotUpdateManifest(identity, version, asset, new Date(legacy.date))).toEqual({
    ...current, build: identity.build,
  });
  expect(workBotUpdateBuild({ ...release, WORKBOT_PUBLIC_ACCOUNT_ORIGIN: portalOrigin })).toEqual(run);
});

test('portal configuration cannot silently fall back to the unsigned GitHub channel', () => {
  const wrongKey = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  for (const key of [undefined, '', 'not a key', publicKey.trimEnd() + '\n', publicKey.slice(0, -1), wrongKey]) {
    expect(() => portalUpdateBuild({ ...portalEnv, WORKBOT_UPDATE_PUBLIC_KEY: key })).toThrow();
  }
  for (const origin of [undefined, '', 'http://portal.workbot.dev', 'https://localhost', portalOrigin + '/bad',
    'https://portal.workbot.dev:444/workbot']) {
    expect(() => portalUpdateBuild({ ...portalEnv, WORKBOT_PUBLIC_ACCOUNT_ORIGIN: origin })).toThrow();
  }
  for (const build of [undefined, '', '145', '2026123101']) {
    expect(() => portalUpdateBuild({ ...portalEnv, WORKBOT_UPDATE_RUN: build })).toThrow();
  }
});

test('rejects malformed or partial build identities', () => {
  for (const run of ['0', '1.5', '-3', '01', '1e3', '9007199254740992']) {
    expect(() => workBotUpdateBuild({ ...release, WORKBOT_UPDATE_RUN: run })).toThrow();
  }
  for (const hash of [undefined, sha.slice(1), sha.toUpperCase(), sha + '0']) {
    expect(() => workBotUpdateBuild({ ...release, GITHUB_SHA: hash })).toThrow();
  }
});

test('the notice binds only the package identity, UTC day and installer integrity, without a URL', () => {
  const build = workBotUpdateBuild({ ...release, WORKBOT_PUBLIC_ACCOUNT_ORIGIN: 'https://example.com' });
  expect(workBotUpdateManifest(build, version, { ...asset, url: 'https://example.com' },
    new Date('2026-12-31T22:01:05-04:00'))).toEqual(current);
  expect(() => workBotUpdateManifest(null, version, asset)).toThrow();
  expect(() => workBotUpdateManifest(build, '1.2.3\nother=1', asset)).toThrow();
  expect(() => workBotUpdateManifest(build, '1234567.1.1', asset)).toThrow();
});

test('only positive integer sizes up to 1 GiB and a lowercase SHA-256 are valid', () => {
  expect(workBotUpdateManifest(run, version, { ...asset, bytes: 1024 ** 3 }).bytes).toBe(1024 ** 3);
  for (const bytes of [undefined, 0, -1, 1.1, '1234', 1024 ** 3 + 1]) {
    expect(() => workBotUpdateManifest(run, version, { ...asset, bytes })).toThrow();
  }
  for (const sha256 of [undefined, asset.sha256.toUpperCase(), asset.sha256.slice(1), 'z'.repeat(64)]) {
    expect(() => workBotUpdateManifest(run, version, { ...asset, sha256 })).toThrow();
  }
});

test('installer digest and size come from the same file bytes', async () => {
  const file = 'scripts/workbot-update-build.mjs';
  const bytes = readFileSync(file);
  expect(await installerInfo(file)).toEqual({
    sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
  });
});

test('requires the exact uploaded installer and manifest from the same published release', () => {
  const args = published();
  expect(verifiedManifest(args)).toEqual(current);
  const [exe, notice] = args.release.assets;
  for (const assets of [
    [notice], [exe], [exe, exe, notice], [exe, { ...notice, digest: exe.digest }],
    [{ ...exe, name: 'other.exe' }, notice], [{ ...exe, state: 'new' }, notice],
    [{ ...exe, size: exe.size + 1 }, notice], [{ ...exe, digest: notice.digest }, notice],
  ]) {
    expect(() => verifiedManifest({ ...args, release: { ...args.release, assets } })).toThrow();
  }
  for (const change of [
    { release: { ...args.release, tag_name: 'latest' } }, { release: { ...args.release, draft: true } },
    { candidate: { ...current, sha: 'a'.repeat(40) } }, { candidate: { ...current, build: run.build + 1 } },
    { candidate: { ...current, bytes: 1 } }, { candidate: { ...current, sha256: '1'.repeat(64) } },
    { download: { ...asset, bytes: 1 } }, { download: { ...asset, sha256: '1'.repeat(64) } },
    { sidecar: null }, { sidecar: Buffer.from('{}') },
  ]) {
    expect(() => verifiedManifest({ ...args, ...change })).toThrow();
  }
});

test('redispatch reuses the released binary even if the initial Pages sync failed', () => {
  const original = { ...current, build: 141, date: '2026-12-29' };
  const args = { ...published(original), created: false, candidate: { ...current, bytes: 2, sha256: '1'.repeat(64) } };
  expect(verifiedManifest(args)).toEqual(original);
  expect(verifiedManifest({ ...args, previous: original })).toEqual(original);
  expect(() => verifiedManifest({ ...args, previous: current })).toThrow();
  expect(() => verifiedManifest({ ...args, created: true })).toThrow();
  expect(() => verifiedManifest({ ...published({ ...original, bytes: 2 }), created: false })).toThrow();
  expect(() => verifiedManifest({ ...published({ ...original, sha: 'f'.repeat(40) }), created: false })).toThrow();
});

test('older published releases can only backfill a matching Pages notice without changing its build', () => {
  const args = { ...published(), created: false, sidecar: null };
  args.release.assets.pop();
  const previous = { ...legacy, build: 140, date: '2026-12-30' };
  expect(verifiedManifest({ ...args, previous })).toEqual({ ...previous, ...asset });
  expect(() => verifiedManifest(args)).toThrow();
  for (const change of [{ sha: 'e'.repeat(40) }, { build: 146 }, { date: '2026-02-31' },
    { bytes: asset.bytes }, { ...asset, sha256: 'e'.repeat(64) }]) {
    expect(() => verifiedManifest({ ...args, previous: { ...previous, ...change } })).toThrow();
  }
});

test('an older or equal build cannot replace a different commit on Pages', () => {
  const previous = { ...legacy, sha: 'b'.repeat(40) };
  expect(verifiedManifest({ ...published(), previous: { ...previous, build: run.build - 1 } })).toEqual(current);
  for (const build of [run.build, run.build + 1]) {
    expect(() => verifiedManifest({ ...published(), previous: { ...previous, build } })).toThrow();
  }
});

test('the portal builds separately on main and same-repository PRs, and only main uploads the staging files', () => {
  const { windows, publish, 'portal-windows': portal } = parse(readFileSync('.github/workflows/workbot-web.yml', 'utf8')).jobs;
  expect(portal.if).toContain("github.repository == 'HIHU-COCO/WorkBot'");
  expect(portal.if).toContain("github.ref == 'refs/heads/main'");
  expect(portal.if).toContain("github.event_name == 'push' || github.event_name == 'workflow_dispatch'");
  expect(portal.if).toContain("github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository");
  expect(portal.env).toBeUndefined();
  expect(portal.needs).toBeUndefined();
  const scoped = portal.steps.filter((step: { env?: unknown }) => step.env);
  expect(scoped).toHaveLength(1);
  const [build] = scoped;
  expect(build.env.WORKBOT_UPDATE_PUBLIC_KEY).toBe('${{ vars.WORKBOT_UPDATE_PUBLIC_KEY }}');
  expect(build.env.WORKBOT_PUBLIC_ACCOUNT_ORIGIN).toBe('${{ vars.WORKBOT_PUBLIC_ACCOUNT_ORIGIN }}');
  expect(build.env.WORKBOT_UPDATE_RUN).toBe('${{ github.run_id }}');
  expect(build.run).toMatch(/--check-portal[\s\S]*npm run dist:win -- --publish never[\s\S]*verify-workbot-account-package\.mjs/);
  expect(build.run).toMatch(/Copy-Item[\s\S]*node scripts\/workbot-update-build\.mjs --portal/);
  const upload = portal.steps.find((s: { uses?: string }) => s.uses === 'actions/upload-artifact@v4');
  expect(upload.if).toBe("github.ref == 'refs/heads/main' && github.event_name != 'pull_request'");
  expect(upload.with.name).toBe('portal-windows-installer');
  expect(upload.with.path.trim().split('\n')).toEqual(['WorkBot-Setup-x64.exe', 'workbot-update.json']);
  expect(JSON.stringify(portal)).not.toMatch(/gh release|gh-pages|secrets\./);
  expect(publish.needs).toEqual(['verify', 'windows']);
  expect(JSON.stringify([windows, publish])).not.toMatch(/portal-windows-installer|WORKBOT_UPDATE_PUBLIC_KEY/);
  expect(publish.steps.some((s: { with?: Record<string, string> }) =>
    s.with?.['sparse-checkout']?.includes('/scripts/workbot-account-origin.mjs'))).toBe(true);
});

test('only the official GitHub Windows build opts into the verified Pages notice', () => {
  const { windows, publish } = parse(readFileSync('.github/workflows/workbot-web.yml', 'utf8')).jobs;
  const build = windows.steps.find((s: { run?: string }) => s.run?.includes('npm run dist:win'));
  expect(build.env.WORKBOT_UPDATE_RUN).toContain(publish.if);
  expect(build.env.WORKBOT_UPDATE_RUN).toContain('github.run_number');
  const inputs = windows.steps.map((s: { run?: string }) => s.run).join('\n');
  expect(inputs).toContain('workbotUpdate src/renderer/components/update/');
  expect(inputs).toContain('appUpdateCoordinator -t WorkBot');
  expect(inputs).toContain('Copy-Item');
  expect(inputs.indexOf('Copy-Item')).toBeLessThan(inputs.indexOf('node scripts/workbot-update-build.mjs'));
  const verify = publish.steps.find((s: { id?: string }) => s.id === 'release');
  expect(verify.run).toContain('.sha == $sha');
  expect(verify.run).toContain('commits/$tag');
  expect(verify.run).toContain('releases/tags/$tag');
  expect(verify.run).toContain('sha256sum "installer/$asset"');
  expect(verify.run).toContain('gh release create "$tag" "installer/$asset" installer/workbot-update.json');
  expect(verify.run).toContain('releases/download/$tag');
  expect(verify.run).toContain('workbot-update-publish.mjs');
  expect(verify.run.indexOf('workbot-update-publish.mjs')).toBeLessThan(verify.run.indexOf('ready=true'));
  const sync = publish.steps.find((s: { run?: string }) => s.run?.includes('push origin HEAD:gh-pages'));
  expect(sync.if).toBe("steps.release.outputs.ready == 'true'");
  expect(sync.run).toContain('workbot-update.json');
  expect(sync.run).toContain('cp verified.json "$notice"');
  expect(sync.run).toMatch(/git -C published add .*workbot-update\.json/);
});
