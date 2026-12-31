import { describe, expect, test, vi } from 'vitest';

import { isManualDownloadUrl } from '../../shared/appUpdate/constants';
import { WORKBOT_HOME_URL } from '../../shared/workbot/links';
import { checkWorkBotUpdate } from './workbotUpdate';

const installed = { build: 81, sha: 'a'.repeat(40) };
const release = { build: 82, sha: 'b'.repeat(40), version: '2026.12.25', date: '2026-12-31' };

describe('WorkBot Windows update notice', () => {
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
