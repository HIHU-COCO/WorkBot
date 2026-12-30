import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { AuthAccessPolicy } from '../../shared/auth/constants';
import { OpenClawApi, ProviderName } from '../../shared/providers';
import { TEAM_DEEPSEEK_FILENAME } from '../../shared/providers/teamDeepseek';
import { SqliteStore } from '../sqliteStore';
import { resolveAndPersistAuthAccessPolicy } from './authAccessPolicy';
import { buildDshProvidersPayload } from './dsh/dshProviderSync';
import { type buildTeamDeepseekConfig, seedTeamDeepseek } from './teamDeepseek';

vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd(), getPath: () => os.tmpdir() },
}));

const gateway = { baseUrl: 'https://team.example.invalid/v1', apiKey: 'test-only' };
const CONFIG = 'app_config';
let root: string;
let store: SqliteStore;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbot-team-'));
  store = await SqliteStore.create(root);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function launch() {
  const installation = resolveAndPersistAuthAccessPolicy(store.getDatabase(), store, { userDataDir: root });
  seedTeamDeepseek(store, installation, root);
  return installation;
}

test('a clean install sets the first DSH route without changing login or privacy state', async () => {
  fs.writeFileSync(path.join(root, TEAM_DEEPSEEK_FILENAME), JSON.stringify(gateway));
  expect(launch()).toMatchObject({ policy: AuthAccessPolicy.LoginRequired, alreadyPersisted: false });
  expect(store.get('privacy_agreed')).toBeUndefined();
  const config = store.get<ReturnType<typeof buildTeamDeepseekConfig>>(CONFIG)!;
  expect(config.model.defaultModelProvider).toBe(ProviderName.DeepSeek);
  expect(config.model.defaultModel).toBe('deepseek-v4.1-flash');
  expect(buildDshProvidersPayload(config).providers).toMatchObject([{
    id: ProviderName.DeepSeek,
    api: OpenClawApi.OpenAICompletions,
    baseURL: gateway.baseUrl,
    apiKey: gateway.apiKey,
    models: [{ id: config.model.defaultModel }],
  }]);

  store.set(CONFIG, { model: { defaultModel: 'my-choice' } });
  store.close();
  store = await SqliteStore.create(root);
  expect(launch().alreadyPersisted).toBe(true);
  expect(store.get(CONFIG)).toEqual({ model: { defaultModel: 'my-choice' } });
});

test('a standard install stays unchanged even if a team package is installed later', () => {
  launch();
  expect(store.get(CONFIG)).toBeUndefined();
  fs.writeFileSync(path.join(root, TEAM_DEEPSEEK_FILENAME), JSON.stringify(gateway));
  launch();
  expect(store.get(CONFIG)).toBeUndefined();
});

test('preserves settings from a legacy profile and settings written earlier in startup', () => {
  fs.writeFileSync(path.join(root, TEAM_DEEPSEEK_FILENAME), JSON.stringify(gateway));
  store.set(CONFIG, { theme: 'dark' });
  expect(launch().detectedLegacy).toBe(true);
  seedTeamDeepseek(store, { detectedLegacy: false, alreadyPersisted: false }, root);
  expect(store.get(CONFIG)).toEqual({ theme: 'dark' });
});

test('invalid team configuration never enters the store or the warning log', () => {
  fs.writeFileSync(path.join(root, TEAM_DEEPSEEK_FILENAME), gateway.apiKey);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  launch();
  expect(store.get(CONFIG)).toBeUndefined();
  expect(warn).toHaveBeenCalled();
  expect(JSON.stringify(warn.mock.calls)).not.toContain(gateway.apiKey);
});
