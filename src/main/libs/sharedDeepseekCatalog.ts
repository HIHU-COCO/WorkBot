import { ApiFormat, ProviderName } from '../../shared/providers/constants';
import { LobsterAIRequestCapability } from '../../shared/providers/lobsterAIRequestOptions';
import { type ModelThinkingConfig, ModelThinkingLevel, OpenClawThinkingLevel } from '../../shared/providers/modelThinking';
import { SHARED_DEEPSEEK_MODEL_ID, SHARED_DEEPSEEK_MODEL_NAME } from '../../shared/providers/sharedDeepseek';

export const sharedDeepseekThinkingConfig: ModelThinkingConfig = {
  defaultLevel: ModelThinkingLevel.High,
  options: [
    { level: ModelThinkingLevel.Off, openclawLevel: OpenClawThinkingLevel.Off },
    { level: ModelThinkingLevel.Low, openclawLevel: OpenClawThinkingLevel.Low },
    { level: ModelThinkingLevel.High, openclawLevel: OpenClawThinkingLevel.High },
    { level: ModelThinkingLevel.Max, openclawLevel: OpenClawThinkingLevel.XHigh },
  ],
};

// Keep this entry out of persisted provider settings. Its availability is tied
// to the current account and to the endpoint pinned by the desktop build.
const sharedModel = {
  modelId: SHARED_DEEPSEEK_MODEL_ID,
  modelName: SHARED_DEEPSEEK_MODEL_NAME,
  provider: ProviderName.DeepSeek,
  apiFormat: ApiFormat.OpenAI,
  accessible: true,
  supportsImage: true,
  supportsThinking: true,
  thinkingConfig: sharedDeepseekThinkingConfig,
  requestCapabilities: [LobsterAIRequestCapability.OptionsV1],
  supportsToolCalling: true,
  agenticReady: true,
  contextWindow: 1_000_000,
  maxTokens: 8192,
  costMultiplier: 0,
};

export function withSharedDeepseek<T extends { modelId: string }>(
  models: readonly T[],
  enabled: boolean,
): Array<T | typeof sharedModel> {
  const catalog = Array.isArray(models)
    ? models.filter(model => model?.modelId?.trim() !== SHARED_DEEPSEEK_MODEL_ID)
    : [];
  return enabled ? [{ ...sharedModel }, ...catalog] : catalog;
}
