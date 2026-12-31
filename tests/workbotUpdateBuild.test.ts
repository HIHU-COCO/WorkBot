import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { installerInfo, workBotUpdateBuild, workBotUpdateManifest } from '../scripts/workbot-update-build.mjs';
import { verifiedManifest } from '../scripts/workbot-update-publish.mjs';

const sha = '0123456789abcdef'.repeat(2) + '01234567';
const release = { WORKBOT_UPDATE_RUN: '145', GITHUB_SHA: sha };
const run = { build: 145, sha };
const version = '2026.12.25';
const asset = { sha256: 'ab'.repeat(32), bytes: 123456 };
const legacy = { ...run, version, date: '2027-01-01' };
const current = { ...legacy, ...asset };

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

test('only the official Windows build opts in and the verified release publishes the notice', () => {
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
