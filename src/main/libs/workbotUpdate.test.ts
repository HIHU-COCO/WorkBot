import { describe, expect, test, vi } from 'vitest';

import { isManualDownloadUrl } from '../../shared/appUpdate/constants';
import { WORKBOT_HOME_URL } from '../../shared/workbot/links';
import { checkWorkBotUpdate, fetchWorkBotInstaller } from './workbotUpdate';

const installed = { build: 81, sha: 'a'.repeat(40) };
const release = { build: 82, sha: 'b'.repeat(40), version: '2026.12.25', date: '2026-12-31' };
const asset = { sha: release.sha, sha256: 'c'.repeat(64), bytes: 128 };
const url = 'https://github.com/HIHU-COCO/WorkBot/releases/download/win-' + release.sha + '/WorkBot-Setup-x64.exe';
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/1517677071/file?sig=test';

describe('WorkBot Windows update notice', () => {
  test('uses the immutable release in this repository, never a feed-supplied URL', async () => {
    const info = await checkWorkBotUpdate(installed, async () =>
      Response.json({ ...release, ...asset, url: 'https://untrusted.example/setup.exe' }));
    expect(info).toMatchObject({ workBotAsset: asset, url, installedBuild: 81, latestVersion: '2026.12.25.82' });
    expect(isManualDownloadUrl(info!.url)).toBe(false);
  });

  test.each([{ bytes: -2 }, { bytes: 1.5 }, { bytes: 2 ** 31 }, { sha256: 'bad' },
    { sha256: null }, { sha256: undefined }, { bytes: undefined }])('rejects malformed asset metadata %o', async fields => {
    await expect(checkWorkBotUpdate(installed, async () =>
      Response.json({ ...release, ...asset, ...fields }))).rejects.toThrow();
  });

  test('accepts one GitHub redirect for this repository and no cookies', async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.redirect(cdn))
      .mockResolvedValueOnce(new Response(new Uint8Array(asset.bytes)));
    const result = await fetchWorkBotInstaller(url, asset, new AbortController().signal, request);
    expect(result.finalOrigin).toBe(new URL(cdn).origin);
    expect(request).toHaveBeenNthCalledWith(1, url, expect.objectContaining({ redirect: 'manual', credentials: 'omit' }));
    expect(request).toHaveBeenNthCalledWith(2, cdn, expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
  });

  test.each([cdn.replace('1517677071', '12'), cdn.replace('.com/', '.com.evil.example/'),
    cdn.replace('https:', 'http:'), cdn.replace('https://', 'https://user@'), cdn.replace('.com/', '.com:8080/'),
    'https://github.com/other/repo/asset.exe'])('rejects an unexpected redirect to %s', async target => {
    const request = vi.fn().mockResolvedValueOnce(Response.redirect(target));
    await expect(fetchWorkBotInstaller(url, asset, new AbortController().signal, request)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  test('refuses an installer for a different commit before sending a request', async () => {
    const request = vi.fn();
    await expect(fetchWorkBotInstaller(url, { ...asset, sha: '0'.repeat(40) }, new AbortController().signal, request))
      .rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  test('rejects a non-HTTPS installer even for the approved repository and commit', async () => {
    const request = vi.fn();
    await expect(fetchWorkBotInstaller(url.replace('https:', 'http:'), asset, new AbortController().signal, request))
      .rejects.toThrow('update-url-untrusted');
    expect(request).not.toHaveBeenCalled();
  });
  test('checks anonymously and only offers the official landing page for a newer build', async () => {
    const fetchManifest = vi.fn(async () => Response.json({
      ...release, url: 'https://untrusted.example/download.exe', changeLog: 'untrusted',
    }));
    const info = await checkWorkBotUpdate(installed, fetchManifest);
    expect(fetchManifest).toHaveBeenCalledWith(WORKBOT_HOME_URL + 'workbot-update.json', {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    });
    expect(info).toMatchObject({
      installedBuild: 81, latestVersion: '2026.12.25.82', date: release.date, url: WORKBOT_HOME_URL,
    });
    expect(JSON.stringify(info)).not.toContain('untrusted');
    expect(isManualDownloadUrl(info!.url)).toBe(true);
    expect(isManualDownloadUrl(WORKBOT_HOME_URL + 'setup.exe')).toBe(false);
  });

  test('does not poll for a local build without release metadata', async () => {
    const fetchManifest = vi.fn();
    expect(await checkWorkBotUpdate(null, fetchManifest)).toBeNull();
    expect(fetchManifest).not.toHaveBeenCalled();
  });

  test.each([{ build: 80 }, { build: 81 }, { sha: installed.sha }])('ignores older or repeated releases %o', async fields => {
    expect(await checkWorkBotUpdate(installed, async () => Response.json({ ...release, ...fields }))).toBeNull();
  });

  test.each([
    { build: '82' }, { build: -1 }, { build: 82.1 }, { build: 1e22 },
    { version: '2026.1.2<script>' }, { sha: 'bad' }, { date: '2026-02-30' }, { date: 'soon' },
  ])('rejects invalid release data %o', async fields => {
    await expect(checkWorkBotUpdate(installed, async () => Response.json({ ...release, ...fields }))).rejects.toThrow();
  });

  test('an unavailable feed is a failed check, never a false up-to-date result', async () => {
    await expect(checkWorkBotUpdate(installed, async () => new Response('', { status: 404 }))).rejects.toThrow();
    await expect(checkWorkBotUpdate(installed, async () => new Response('<html>'))).rejects.toThrow();
  });
});
