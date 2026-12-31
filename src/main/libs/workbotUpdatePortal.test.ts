import { generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, test, vi } from 'vitest';

import { checkWorkBotUpdate, fetchWorkBotInstaller } from './workbotUpdate';

// Use an ephemeral signing identity. No release material is needed on disk or in CI.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const origin = 'https://updates.example.test/workbot';
const installed = {
  build: 41, sha: '1'.repeat(40), origin,
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
};
const release = {
  channel: 'workbot.windows.x64.v1', origin, build: 42, sha: '2'.repeat(40),
  version: '2026.12.31', date: '2026-12-31', bytes: 4096, sha256: '3'.repeat(64),
  notes: { zh: ['优化安装体验'], en: ['Improved installation'] },
};
const manifestUrl = origin + '/releases/windows.json';
const installerUrl = origin + '/releases/' + release.version + '/WorkBot-Setup-x64.exe';
const githubAsset = { sha: release.sha, sha256: release.sha256, bytes: release.bytes };
const githubUrl = 'https://github.com/HIHU-COCO/WorkBot/releases/download/win-' + release.sha + '/WorkBot-Setup-x64.exe';
const noticeLimit = 16 * 1024;

function signedEntry(fields: Record<string, unknown> = {}) {
  const data = { ...release, ...fields };
  const payload = JSON.stringify(data);
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
  return { version: data.version, bytes: data.bytes, update: { payload, signature } };
}

function check(windows: unknown) {
  return checkWorkBotUpdate(installed, async () => Response.json({ windows }));
}

async function expectPortalFailure(response: Response, identity = installed) {
  const fetchManifest = vi.fn(async () => response);
  await expect(checkWorkBotUpdate(identity, fetchManifest)).rejects.toThrow();
  expect(fetchManifest).toHaveBeenCalledExactlyOnceWith(manifestUrl, expect.anything());
}

describe('WorkBot signed Windows portal', () => {
  test('derives the installer URL only from the pinned origin and signed version', async () => {
    const url = 'https://other.example.test/installer.exe';
    const windows = { ...signedEntry({ url }), url };
    const fetchManifest = vi.fn(async () => Response.json({ windows }));
    const info = await checkWorkBotUpdate(installed, fetchManifest);
    expect(fetchManifest).toHaveBeenCalledExactlyOnceWith(manifestUrl, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    });
    expect(info).toMatchObject({
      installedBuild: installed.build, latestVersion: '2026.12.31.42', date: release.date, url: installerUrl,
      changeLog: { zh: { content: release.notes.zh }, en: { content: release.notes.en } },
    });
    expect(info?.workBotAsset).toEqual({ ...githubAsset, portalVersion: release.version });
    expect(JSON.stringify(info)).not.toContain(url);
  });

  test('downloads only the versioned portal installer without redirects or session credentials', async () => {
    const info = await check(signedEntry());
    if (!info?.workBotAsset) throw new Error('Expected a signed portal asset');
    const signal = new AbortController().signal;
    const response = new Response(new Uint8Array(release.bytes));
    const request = vi.fn(async () => response);
    const result = await fetchWorkBotInstaller(info.url, info.workBotAsset, signal, request, installed);
    expect(request).toHaveBeenCalledExactlyOnceWith(installerUrl, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    });
    expect(result.response).toBe(response);
    expect(result.finalOrigin).toBe(new URL(origin).origin);
  });

  test('cannot substitute a GitHub release or another portal version before download', async () => {
    const signal = new AbortController().signal;
    const request = vi.fn();
    const portalAsset = { ...githubAsset, portalVersion: release.version };
    await expect(fetchWorkBotInstaller(githubUrl, githubAsset, signal, request, installed)).rejects.toThrow();
    await expect(fetchWorkBotInstaller(githubUrl, portalAsset, signal, request, installed)).rejects.toThrow();
    await expect(fetchWorkBotInstaller(installerUrl, { ...portalAsset, portalVersion: '2027.1.1' },
      signal, request, installed)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  test('requires a strictly newer build, including for a rebuild of the same commit', async () => {
    for (const build of [40, 41]) {
      expect(await check(signedEntry({ build, version: '2099.1.1' }))).toBeNull();
    }
    expect(await check(signedEntry({ sha: installed.sha }))).toMatchObject({
      latestVersion: '2026.12.31.42', workBotAsset: { sha: installed.sha },
    });
  });

  test('never accepts an unsigned GitHub manifest or retries another channel', async () => {
    const { version, bytes } = release;
    await expectPortalFailure(Response.json(release));
    await expectPortalFailure(Response.json({ ...release, windows: { version, bytes } }));
    const windows = signedEntry();
    windows.update.signature = 'invalid';
    await expectPortalFailure(Response.json({ ...release, windows }));
  });

  test('rejects a valid signature from a different Ed25519 key', async () => {
    const other = generateKeyPairSync('ed25519').publicKey;
    await expectPortalFailure(Response.json({ windows: signedEntry() }), {
      ...installed, publicKey: other.export({ format: 'der', type: 'spki' }).toString('base64'),
    });
  });

  test.each([
    { sha256: '4'.repeat(64) }, { bytes: 8192 }, { version: '2027.1.1' }, { build: 43 },
    { notes: { zh: ['修改'], en: [] } },
  ])('rejects tampered payload fields even when the outer metadata matches %o', async fields => {
    const entry = signedEntry(fields);
    entry.update.signature = signedEntry().update.signature;
    await expectPortalFailure(Response.json({ windows: entry }));
  });

  test.each([{ version: '2027.1.1' }, { bytes: release.bytes + 1 }])(
    'rejects outer metadata mismatching the signed payload %o', async fields => {
      await expect(check({ ...signedEntry(), ...fields })).rejects.toThrow();
    },
  );

  test.each([
    { channel: 'different.channel' }, { origin: 'https://other.example.test/workbot' },
    { build: 0 }, { build: 42.5 }, { build: Number.MAX_SAFE_INTEGER + 1 }, { build: '42' },
    { sha: 'a'.repeat(39) }, { sha256: 'z'.repeat(64) }, { date: '2026-02-30' }, { date: '2026-2-3' },
    { version: '../1.2.3' }, { version: '1.2.3.4' }, { bytes: 0 }, { bytes: 1.5 }, { bytes: 1024 ** 3 + 1 },
    { notes: null }, { notes: { zh: ['  '], en: [] } }, { notes: { zh: [], en: [1] } },
    { notes: { zh: Array(9).fill('a'), en: [] } }, { notes: { zh: [], en: ['a'.repeat(181)] } },
  ])('validates the release contract even when correctly signed %o', async fields => {
    await expect(check(signedEntry(fields))).rejects.toThrow();
  });

  test('refuses incomplete channel pins and insecure origins before requesting anything', async () => {
    const fetchManifest = vi.fn();
    for (const fields of [{ origin: '' }, { publicKey: '' }, { origin: 'http://updates.example.test' }]) {
      await expect(checkWorkBotUpdate({ ...installed, ...fields }, fetchManifest)).rejects.toThrow();
    }
    expect(fetchManifest).not.toHaveBeenCalled();
  });

  test('fails closed on redirects, unavailable or malformed feeds, and declared or streamed oversize notices', async () => {
    const body = JSON.stringify({ windows: signedEntry() });
    const redirected = new Response(body);
    Object.defineProperty(redirected, 'redirected', { value: true });
    for (const response of [
      redirected, new Response(body, { status: 503 }), new Response('<html>'),
      new Response(body, { headers: { 'content-length': String(noticeLimit + 1) } }),
      new Response(body + ' '.repeat(noticeLimit)),
    ]) {
      await expectPortalFailure(response);
    }
  });
});
