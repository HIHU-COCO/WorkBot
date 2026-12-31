import { AgentId } from '@shared/agent/constants';
import { ApiFormat, OpenClawProviderId, ProviderName } from '@shared/providers/constants';
import { SHARED_DEEPSEEK_MODEL_ID, SHARED_DEEPSEEK_MODEL_NAME } from '@shared/providers/sharedDeepseek';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { resolveEffectiveModel } from '../components/cowork/agentModelSelection';
import { buildCoworkStartPlan } from '../components/cowork/coworkStartRequest';
import ModelSelector from '../components/ModelSelector';
import { store } from '../store';
import { setLoggedOut } from '../store/slices/authSlice';
import { clearServerModels, ServerModelLoadStatus, setAvailableModels } from '../store/slices/modelSlice';
import { CoworkCollaborationMode } from '../types/cowork';
import { authService } from './auth';
import { buildCoworkCapabilitySelection } from './coworkCapabilitySelection';
import { i18nService } from './i18n';
import { resolveNewTaskModelSelection } from './newTaskModelSelection';

const user = { userId: 'workbot-test-1', yid: 'workbot-test-1', nickname: 'Tester', accountMode: 'personal', avatarUrl: null };
const shared = {
  modelId: SHARED_DEEPSEEK_MODEL_ID, modelName: SHARED_DEEPSEEK_MODEL_NAME,
  provider: ProviderName.DeepSeek, apiFormat: ApiFormat.OpenAI, accessible: true,
  agenticReady: true, supportsToolCalling: true, costMultiplier: 0,
};
const getModels = vi.fn(async () => ({ success: true, models: [shared] }));
const browserLogin = vi.fn();
const originalModels = store.getState().model.availableModels;

beforeEach(() => {
  store.dispatch(setLoggedOut());
  store.dispatch(setAvailableModels([]));
  vi.spyOn(authService, 'fetchProfileSummary').mockResolvedValue(undefined);
  vi.stubGlobal('window', {
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    electron: {
      auth: {
        workBotSignIn: async () => ({ success: true, user }),
        getCachedSnapshot: async () => ({ success: false, hasCredentials: false }),
        getUser: async () => ({ success: true, user, enterpriseContext: null }),
        getModels, login: browserLogin,
        getPendingCallback: async () => null, onCallback: vi.fn(), onSessionChanged: vi.fn(),
        onLifecycleEvent: vi.fn(), onQuotaChanged: vi.fn(),
      },
      enterpriseAccount: { onContextInvalidated: vi.fn() },
      window: { onStateChanged: vi.fn() },
    },
  });
});

afterEach(() => {
  authService.destroy();
  store.dispatch(setLoggedOut());
  store.dispatch(clearServerModels());
  store.dispatch(setAvailableModels(originalModels));
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each(['email', 'restart'] as const)('WorkBot %s uses shared DeepSeek for a new task without a local API key', async source => {
  if (source === 'email') {
    const result = await authService.signInWorkBot({ email: 'test@example.com', password: 'example-only', register: false });
    expect(result.success).toBe(true);
  } else {
    await authService.init();
  }
  await vi.waitFor(() => expect(store.getState().model.serverModelLoadStatus).toBe(ServerModelLoadStatus.Ready));
  const { model, auth } = store.getState();
  expect(auth.isLoggedIn).toBe(true);
  expect(auth.quota).toBeNull();
  expect(browserLogin).not.toHaveBeenCalled();
  expect(getModels).toHaveBeenCalledOnce();
  const home = resolveNewTaskModelSelection(model, AgentId.Main);
  expect(home.usesSharedDeepseek).toBe(true);
  expect(home.startModel.crossesBillingSide).toBe(false);
  const effective = resolveEffectiveModel({
    sessionId: undefined, agentSelectedModel: null, globalSelectedModel: home.selectedModel,
  });
  expect(effective).toMatchObject({
    id: SHARED_DEEPSEEK_MODEL_ID, name: SHARED_DEEPSEEK_MODEL_NAME,
    providerKey: ProviderName.LobsteraiServer, accessible: true, busy: false, agenticReady: true,
  });
  const picker = renderToStaticMarkup(createElement(Provider, {
    store, children: createElement(ModelSelector, { value: effective, onChange: vi.fn() }),
  }));
  expect(picker).toContain(SHARED_DEEPSEEK_MODEL_NAME);
  expect(picker).not.toContain(i18nService.t('modelSelectorNoModels'));
  const plan = buildCoworkStartPlan({
    prompt: 'Hello', title: 'Hello', agentId: AgentId.Main, cwd: '', kitIds: [],
    collaborationMode: CoworkCollaborationMode.Default,
    capabilities: buildCoworkCapabilitySelection([], [], [], {}, []),
    modelRef: home.selectedModelRef,
  });
  expect(plan.options.modelOverride).toBe(`${OpenClawProviderId.LobsteraiServer}/${SHARED_DEEPSEEK_MODEL_ID}`);
});

test('an already signed-in user can receive a newly available shared model on refresh', async () => {
  getModels.mockResolvedValueOnce({ success: true, models: [] });
  await authService.refreshAuthState();
  expect(store.getState().model.availableModels).toEqual([]);
  await authService.refreshServerModels();
  expect(resolveNewTaskModelSelection(store.getState().model, AgentId.Main).usesSharedDeepseek).toBe(true);
  expect(browserLogin).not.toHaveBeenCalled();
});

test('a live catalog refresh respects a personal DeepSeek model and removes unavailable shared access', async () => {
  const local = { id: SHARED_DEEPSEEK_MODEL_NAME, name: 'My DeepSeek', providerKey: ProviderName.DeepSeek };
  store.dispatch(setAvailableModels([local]));
  await authService.refreshAuthState();
  expect(store.getState().model.availableModels).toHaveLength(2);
  expect(resolveNewTaskModelSelection(store.getState().model, AgentId.Main)).toMatchObject({
    selectedModel: local, usesSharedDeepseek: false,
  });
  getModels.mockResolvedValueOnce({ success: true, models: [] });
  await authService.refreshServerModels();
  expect(store.getState().model.availableModels).toEqual([local]);
  expect(store.getState().model.defaultSelectedModel).toEqual(local);
});
