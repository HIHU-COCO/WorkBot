import { expect, test, vi } from 'vitest';

import { LogReporterAction } from '../../shared/analytics/constants';
import { MainLogReporter } from './mainLogReporter';
import { blockLegacyService } from './workbotPublicPrivacy';

vi.mock('../appConstants', () => ({ IS_PUBLIC_WINDOWS: true }));

test('public desktop blocks upstream identity, telemetry and update endpoints', () => {
  for (const url of [
    'https://lobsterai.youdao.com/portal#/login',
    'https://lobsterai-server.youdao.com/api/auth/refresh',
    'https://lobsterai-server-test.youdao.com/api/user/quota',
    'https://lobsterai-server.inner.youdao.com/api/user/profile',
    'https://rlogs.youdao.com/rlog.php',
    'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/login-url',
    'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/update-manual',
  ]) expect(blockLegacyService(url)).toBe(true);
});

test('WorkBot services, anonymous catalogs and unrelated hosts stay available', () => {
  for (const url of [
    'https://accounts.workbot.test/workbot/api/login',
    'https://hihu-coco.github.io/WorkBot/workbot-update.json',
    'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/skill-store',
    'https://lobsterai.youdao.com.example.org/',
  ]) expect(blockLegacyService(url)).toBe(false);
});

test('public Windows build skips usage collection even with a pre-existing enabled setting', async () => {
  const fetch = vi.fn();
  const get = vi.fn();
  const reporter = new MainLogReporter({
    store: { get, set: vi.fn() },
    appVersion: '1.0.0', environment: 'production', fetch,
  });
  expect(reporter.captureContext()).toBeNull();
  expect(await reporter.report({ action: LogReporterAction.ExpertJourney })).toBe(false);
  expect(get).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
