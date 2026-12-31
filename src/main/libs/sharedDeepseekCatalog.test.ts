import { beforeEach, describe, expect, test, vi } from 'vitest';

// @ts-expect-error The bundled DSH bridge is a pure ESM module without declarations.
import { invokeModelApiStream } from '../../../dsh-bundles/lobsterai-host/plugins/model-bridge-helpers.mjs';
import { OpenClawApi, ProviderName } from '../../shared/providers';
import { SHARED_DEEPSEEK_MODEL_ID, SHARED_DEEPSEEK_MODEL_NAME } from '../../shared/providers/sharedDeepseek';
import type { SqliteStore } from '../sqliteStore';
import {
  clearServerModelMetadata,
  evaluateServerModelRunGate,
  getAllServerModelMetadata,
  getServerModelMetadata,
  resolveRawApiConfig,
  setAuthTokensGetter,
  setServerBaseUrlGetter,
  setSharedDeepseekAccessGetter,
  setStoreGetter,
  updateServerModelMetadataFromResponse,
} from './claudeSettings';
import { resolveEffectiveDshReasoningEffort } from './dsh/dshModelSelection';
import { buildDshProvidersPayload } from './dsh/dshProviderSync';
import { getModelAuthProxyUrl } from './modelAuthProxy';
import { PROXY_TOKEN_PLACEHOLDER } from './providerSelection';
import { withSharedDeepseek } from './sharedDeepseekCatalog';
import { runStartupCacheWarmup } from './startupCacheWarmup';

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }));
vi.mock('./modelAuthProxy', () => ({ getModelAuthProxyUrl: vi.fn() }));

const plan = { modelId: 'existing-plan-model', accessible: true };
const reserved = { modelId: SHARED_DEEPSEEK_MODEL_ID, apiFormat: 'anthropic' };

beforeEach(() => {
  clearServerModelMetadata();
  setSharedDeepseekAccessGetter(null);
  setAuthTokensGetter(() => ({ accessToken: 'fixture', refreshToken: 'fixture' }));
  setServerBaseUrlGetter(() => 'https://account.test');
  vi.mocked(getModelAuthProxyUrl).mockReturnValue('http://127.0.0.1:1234');
});

describe('shared DeepSeek catalog', () => {
  test('offers a distinct chat-completions model without mutating the account catalog', () => {
    const original = [plan, reserved];
    const models = withSharedDeepseek(original, true);
    expect(original).toEqual([plan, reserved]);
    expect(models).toEqual([
      expect.objectContaining({
        modelId: SHARED_DEEPSEEK_MODEL_ID, modelName: SHARED_DEEPSEEK_MODEL_NAME,
        apiFormat: 'openai', accessible: true, costMultiplier: 0, maxTokens: 8192,
      }),
      plan,
    ]);
    expect(withSharedDeepseek(models, true)).toEqual(models);
    updateServerModelMetadataFromResponse(models);
    expect(evaluateServerModelRunGate(SHARED_DEEPSEEK_MODEL_ID).allowed).toBe(true);
    clearServerModelMetadata();
    expect(evaluateServerModelRunGate(SHARED_DEEPSEEK_MODEL_ID).allowed).toBe(false);
  });

  test('filters stale or impersonated shared models when the endpoint is unavailable', () => {
    expect(withSharedDeepseek([plan, reserved, { modelId: ' ' + reserved.modelId }], false)).toEqual([plan]);
    expect(withSharedDeepseek([], false)).toEqual([]);
  });

  test('resolves verified WorkBot sessions solely through the local gateway, then revokes cached access', () => {
    const legacyTokens = vi.fn(() => null);
    const legacyOrigin = vi.fn(() => 'https://legacy.test');
    setAuthTokensGetter(legacyTokens);
    setServerBaseUrlGetter(legacyOrigin);
    setStoreGetter(() => ({ get: () => undefined }) as unknown as SqliteStore);
    let active = true;
    setSharedDeepseekAccessGetter(() => active);
    expect(resolveRawApiConfig().config).toBeNull();
    updateServerModelMetadataFromResponse(withSharedDeepseek([], true));

    expect(resolveRawApiConfig().config).toMatchObject({
      model: SHARED_DEEPSEEK_MODEL_ID, apiKey: PROXY_TOKEN_PLACEHOLDER,
      baseURL: 'http://127.0.0.1:1234/v1/lobsterai-server',
    });
    expect(getAllServerModelMetadata().map(m => m.modelId)).toEqual([SHARED_DEEPSEEK_MODEL_ID]);
    expect(evaluateServerModelRunGate(SHARED_DEEPSEEK_MODEL_ID).allowed).toBe(true);
    vi.mocked(getModelAuthProxyUrl).mockReturnValueOnce(null);
    expect(resolveRawApiConfig().config).toBeNull();

    active = false;
    expect(resolveRawApiConfig().config).toBeNull();
    expect(getAllServerModelMetadata()).toEqual([]);
    expect(getServerModelMetadata(SHARED_DEEPSEEK_MODEL_ID)).toBeNull();
    expect(evaluateServerModelRunGate(SHARED_DEEPSEEK_MODEL_ID).allowed).toBe(false);
    expect(legacyTokens).not.toHaveBeenCalled();
    expect(legacyOrigin).not.toHaveBeenCalled();
  });

  test('the session gate overrides stale legacy credentials and cannot authorize paid plan models', () => {
    setStoreGetter(() => ({ get: () => undefined }) as unknown as SqliteStore);
    updateServerModelMetadataFromResponse(withSharedDeepseek([], true));
    setSharedDeepseekAccessGetter(() => false);
    expect(resolveRawApiConfig().config).toBeNull();

    setSharedDeepseekAccessGetter(() => true);
    updateServerModelMetadataFromResponse([reserved]);
    expect(resolveRawApiConfig().config).toBeNull();
    expect(getAllServerModelMetadata()).toEqual([]);
    setAuthTokensGetter(() => null);
    updateServerModelMetadataFromResponse(withSharedDeepseek([plan], true));
    const model = { defaultModel: plan.modelId, defaultModelProvider: ProviderName.LobsteraiServer };
    setStoreGetter(() => ({ get: () => ({ model }) }) as unknown as SqliteStore);
    expect(resolveRawApiConfig().config).toBeNull();
  });

  test('uses the local IPC chat-completions route and the relay output budget', () => {
    const [shared] = withSharedDeepseek([], true);
    const origin = 'http://127.0.0.1:1234';
    const { providers } = buildDshProvidersPayload({
      modelAuthProxyUrl: origin,
      modelAuthProxySecret: 'local-ipc-fixture',
      providers: {
        [ProviderName.LobsteraiServer]: {
          enabled: true, authType: 'lobster_plan', apiFormat: shared.apiFormat,
          models: [{ ...shared, id: shared.modelId, name: shared.modelName }],
        },
      },
    });
    expect(providers[0]).toMatchObject({
      api: OpenClawApi.OpenAICompletions,
      baseURL: origin + '/v1/' + ProviderName.LobsteraiServer,
      apiKey: 'local-ipc-fixture',
      models: [expect.objectContaining({
        id: SHARED_DEEPSEEK_MODEL_ID, maxTokens: 8192,
        requestOptionsVersion: 1,
        thinkingConfig: {
          defaultLevel: 'high',
          options: [
            { level: 'off', openclawLevel: 'off' },
            { level: 'low', openclawLevel: 'low' },
            { level: 'high', openclawLevel: 'high' },
            { level: 'max', openclawLevel: 'xhigh' },
          ],
        },
      })],
    });
  });

  test.each([['off', 'off'], ['low', 'low'], ['high', 'high'], ['max', 'max'], [null, 'high']])(
    'passes session selection %s through the cached catalog and DSH bridge as %s', (selection, expected) => {
      const [model] = withSharedDeepseek([], true);
      updateServerModelMetadataFromResponse([model]);
      const modelMetadata = getServerModelMetadata(model.modelId);
      const reasoningEffort = resolveEffectiveDshReasoningEffort({
        providerId: ProviderName.LobsteraiServer, modelMetadata, sessionThinkingLevel: selection,
      });
      expect(reasoningEffort).toBe(expected);
      const payload = {};
      invokeModelApiStream({
        method: 'streamSimple',
        apiImpl: {
          streamSimple: (_model: unknown, _context: unknown, options: { onPayload: (p: object) => void }) =>
            options.onPayload(payload),
        },
        model: { id: model.modelId, api: OpenClawApi.OpenAICompletions },
        modelMeta: { thinkingConfig: modelMetadata?.thinkingConfig, requestOptionsVersion: 1 },
        requestContext: { reasoningEffort },
      });
      expect(payload).toEqual({ lobsterai_options: { version: 1, thinking: { level: expected } } });
    },
  );

  test('warmup keeps the shared row out of the persisted catalog and rejects stale sessions', async () => {
    const warm = (current: boolean) => runStartupCacheWarmup({
      serverBaseUrl: 'https://account.test', appendKeyfromQuery: url => url,
      fetchWithAuth: async url => url.includes('/api/user/quota')
        ? new Response(null, { status: 503 })
        : Response.json({ code: 0, data: [plan] }),
      cachedSubscriptionStatus: 'free', clientVersion: '1', t: key => key,
      isCurrentSession: () => current, sharedDeepseekEnabled: () => true,
    });
    expect((await warm(true)).serverModels).toEqual([plan]);
    setStoreGetter(() => ({ get: () => undefined }) as unknown as SqliteStore);
    expect(resolveRawApiConfig().config).toMatchObject({
      model: SHARED_DEEPSEEK_MODEL_ID, apiKey: PROXY_TOKEN_PLACEHOLDER,
      baseURL: 'http://127.0.0.1:1234/v1/lobsterai-server',
    });
    vi.mocked(getModelAuthProxyUrl).mockReturnValueOnce(null);
    expect(resolveRawApiConfig().config).toBeNull();
    clearServerModelMetadata();
    await warm(false);
    expect(evaluateServerModelRunGate(SHARED_DEEPSEEK_MODEL_ID).allowed).toBe(false);
  });

  test('prefers shared service to an unconfigured placeholder but preserves explicit selections', () => {
    updateServerModelMetadataFromResponse(withSharedDeepseek([plan], true));
    const config = {
      model: { defaultModel: 'deepseek-v4-flash', defaultModelProvider: 'deepseek' },
      providers: { deepseek: {
        enabled: false, apiKey: 'custom', apiFormat: 'openai', baseUrl: 'https://personal.test',
        models: [{ id: 'deepseek-v4-flash' }],
      } },
    };
    setStoreGetter(() => ({ get: () => config }) as unknown as SqliteStore);
    expect(resolveRawApiConfig().config?.model).toBe(SHARED_DEEPSEEK_MODEL_ID);
    config.providers.deepseek.enabled = true;
    expect(resolveRawApiConfig().config?.baseURL).toBe('https://personal.test');
    config.model = { defaultModel: plan.modelId, defaultModelProvider: ProviderName.LobsteraiServer };
    expect(resolveRawApiConfig().config?.model).toBe(plan.modelId);
  });

  test('never resolves a stale shared selection as an ordinary plan or personal model', () => {
    const config = {
      model: { defaultModel: SHARED_DEEPSEEK_MODEL_ID, defaultModelProvider: ProviderName.LobsteraiServer },
      providers: { deepseek: {
        enabled: true, apiKey: 'custom', apiFormat: 'openai', baseUrl: 'https://personal.test',
        models: [{ id: SHARED_DEEPSEEK_MODEL_NAME }],
      } },
    };
    setStoreGetter(() => ({ get: () => config }) as unknown as SqliteStore);
    expect(resolveRawApiConfig().config).toBeNull();
    updateServerModelMetadataFromResponse(withSharedDeepseek([plan], true));
    setAuthTokensGetter(() => null);
    expect(resolveRawApiConfig().config).toBeNull();
  });
});
