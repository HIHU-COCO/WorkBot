import { describe, expect, test, vi } from 'vitest';

import { type AppUpdateRuntimeState, AppUpdateStatus } from '../../../shared/appUpdate/constants';
import {
  getUpdateInstallWarning,
  isAppUpdateReadyToInstall,
  nextWorkBotUpdatePrompt,
  shouldShowAppUpdateNotice,
  UpdateInstallWarning,
} from './appUpdateNoticeState';

const createState = (
  status: AppUpdateRuntimeState['status'],
  overrides: Partial<AppUpdateRuntimeState> = {},
): AppUpdateRuntimeState => ({
  status,
  source: null,
  info: {
    latestVersion: '2026.9.4',
    date: '2026-09-04',
    changeLog: { zh: { title: '', content: [] }, en: { title: '', content: [] } },
    url: 'https://updates.example.com/lobsterai-2026.9.4.dmg',
  },
  progress: null,
  readyFilePath: null,
  readyFileHash: null,
  errorMessage: null,
  ...overrides,
});

describe('WorkBot update confirmation', () => {
  test('prompts once per ready version, including a restored installer on the next launch', () => {
    const state = createState(AppUpdateStatus.Ready, { readyFilePath: 'workbot.exe' });
    expect(nextWorkBotUpdatePrompt(state, null)).toBeNull();
    state.info!.workBotAsset = { sha: 'a'.repeat(40), sha256: 'b'.repeat(64), bytes: 100 };
    const version = nextWorkBotUpdatePrompt(state, null);
    expect(version).toBe(state.info!.latestVersion);
    expect(nextWorkBotUpdatePrompt(state, version)).toBeNull();
    expect(nextWorkBotUpdatePrompt({ ...state, installIncomplete: true }, null)).toBe(version);
    expect(nextWorkBotUpdatePrompt({ ...state, readyFilePath: null }, null)).toBeNull();
    expect(nextWorkBotUpdatePrompt({ ...state, errorMessage: 'install failed' }, null)).toBeNull();
    for (const status of [AppUpdateStatus.Checking, AppUpdateStatus.Downloading, AppUpdateStatus.Error]) {
      expect(nextWorkBotUpdatePrompt({ ...state, status }, null)).toBeNull();
    }
    state.info!.latestVersion += '.2';
    expect(nextWorkBotUpdatePrompt(state, version)).toBe(state.info!.latestVersion);
  });

  test('only skips the extra workload warning if both sources report idle', async () => {
    const idle = vi.fn(async () => ({ hasActiveWorkloads: false }));
    expect(await getUpdateInstallWarning(true, idle)).toBe(UpdateInstallWarning.Running);
    expect(idle).not.toHaveBeenCalled();
    expect(await getUpdateInstallWarning(false, idle)).toBeNull();
    expect(await getUpdateInstallWarning(false, async () => ({ hasActiveWorkloads: true })))
      .toBe(UpdateInstallWarning.Running);
    expect(await getUpdateInstallWarning(false)).toBe(UpdateInstallWarning.Unknown);
    expect(await getUpdateInstallWarning(false, vi.fn().mockRejectedValue(new Error('IPC unavailable'))))
      .toBe(UpdateInstallWarning.Unknown);
  });
});

describe('shouldShowAppUpdateNotice', () => {
  test('stays silent while nothing is known or a download is in flight', () => {
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Idle))).toBe(false);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Checking))).toBe(false);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Downloading, {
      progress: { received: 10, total: 100, percent: 0.1, speed: 5 },
    }))).toBe(false);
  });

  test('surfaces states that need the user', () => {
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Available))).toBe(true);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Ready, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(true);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Installing, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(true);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Error, {
      errorMessage: 'Download failed',
    }))).toBe(true);
  });

  test('keeps a ready update visible through a routine re-check', () => {
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Checking, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(true);
  });

  test('never shows anything without update metadata', () => {
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Error, { info: null }))).toBe(false);
    expect(shouldShowAppUpdateNotice(createState(AppUpdateStatus.Ready, {
      info: null,
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(false);
  });
});

describe('isAppUpdateReadyToInstall', () => {
  test('requires a verified installer path', () => {
    expect(isAppUpdateReadyToInstall(createState(AppUpdateStatus.Ready))).toBe(false);
    expect(isAppUpdateReadyToInstall(createState(AppUpdateStatus.Ready, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(true);
  });

  test('treats a re-check of a ready update as still ready', () => {
    expect(isAppUpdateReadyToInstall(createState(AppUpdateStatus.Checking, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(true);
    expect(isAppUpdateReadyToInstall(createState(AppUpdateStatus.Downloading, {
      readyFilePath: '/tmp/update.dmg',
    }))).toBe(false);
  });
});
