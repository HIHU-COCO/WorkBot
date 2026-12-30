import { ApiFormat, ProviderName } from '@shared/providers';
import { afterEach, expect, test, vi } from 'vitest';

import { buildTeamDeepseekConfig } from '../../main/libs/teamDeepseek';
import { CONFIG_KEYS } from '../config';
import { store } from '../store';
import { setServerModels } from '../store/slices/modelSlice';
import { applyAppConfigToStore } from './appConfigModels';
import { configService } from './config';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('a fresh team installation keeps its local DeepSeek selection through migration and server catalog refresh', async () => {
  const endpoint = { baseUrl: 'https://team.example.invalid/v1', apiKey: 'test-only' };
  const modelId = 'deepseek-v4.1-flash';
  const localModel = { id: modelId, name: modelId, providerKey: ProviderName.DeepSeek };
  const data = new Map<string, unknown>([
    [CONFIG_KEYS.APP_CONFIG, buildTeamDeepseekConfig(endpoint)],
  ]);
  vi.stubGlobal('window', {
    electron: {
      store: {
        get: async (key: string) => data.get(key),
        set: async (key: string, value: unknown) => { data.set(key, value); },
      },
    },
  });

  await configService.init();
  const config = configService.getConfig();
  expect(config.providers?.[ProviderName.DeepSeek]).toMatchObject({
    ...endpoint,
    enabled: true,
    apiFormat: ApiFormat.OpenAI,
    models: [{ id: localModel.id }],
  });
  expect(config.model).toMatchObject({
    defaultModel: localModel.id,
    defaultModelProvider: localModel.providerKey,
  });
  expect(applyAppConfigToStore()).toMatchObject([localModel]);
  expect(store.getState().model.defaultSelectedModel).toMatchObject(localModel);

  // A plan model can have the same ID without being the same route.
  const serverModel = {
    id: localModel.id,
    name: 'Plan model',
    providerKey: ProviderName.LobsteraiServer,
    isServerModel: true,
    accessible: true,
  };
  store.dispatch(setServerModels([serverModel]));
  expect(store.getState().model.availableModels).toMatchObject([serverModel, localModel]);
  expect(store.getState().model.defaultSelectedModel).toMatchObject(localModel);

  await configService.init();
  expect(applyAppConfigToStore()).toMatchObject([localModel]);
  expect(store.getState().model.defaultSelectedModel).toMatchObject(localModel);
});
