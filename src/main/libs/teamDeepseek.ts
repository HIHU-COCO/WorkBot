import fs from 'fs';
import path from 'path';

import { ApiFormat, ProviderName } from '../../shared/providers/constants';
import {
  parseTeamDeepseekConfig,
  TEAM_DEEPSEEK_FILENAME,
  TEAM_DEEPSEEK_MODEL_ID,
  type TeamDeepseekConfig,
} from '../../shared/providers/teamDeepseek';
import type { AuthAccessPolicyKvPort, ResolveAuthAccessPolicyResult } from './authAccessPolicy';

const APP_CONFIG_KEY = 'app_config';

export function buildTeamDeepseekConfig({ baseUrl, apiKey }: TeamDeepseekConfig) {
  const model = {
    id: TEAM_DEEPSEEK_MODEL_ID,
    name: TEAM_DEEPSEEK_MODEL_ID,
    supportsImage: true,
    supportsThinking: true,
    contextWindow: 1_000_000,
  };
  return {
    api: { baseUrl, key: apiKey },
    model: {
      availableModels: [model],
      defaultModel: model.id,
      defaultModelProvider: ProviderName.DeepSeek,
    },
    providers: {
      [ProviderName.DeepSeek]: {
        enabled: true,
        apiFormat: ApiFormat.OpenAI,
        baseUrl,
        apiKey,
        models: [model],
      },
    },
    // The old DeepSeek catalog migration adds two models absent from the team gateway.
    providerModelMigrationVersions: { [ProviderName.DeepSeek]: 1 },
  };
}

export function seedTeamDeepseek(
  store: AuthAccessPolicyKvPort,
  installation: Pick<ResolveAuthAccessPolicyResult, 'alreadyPersisted' | 'detectedLegacy'>,
  resourcesPath: string,
): void {
  if (installation.alreadyPersisted || installation.detectedLegacy || store.get(APP_CONFIG_KEY) !== undefined) {
    return;
  }
  const file = path.join(resourcesPath, TEAM_DEEPSEEK_FILENAME);
  if (!fs.existsSync(file)) return;

  let team: TeamDeepseekConfig;
  try {
    team = parseTeamDeepseekConfig(fs.readFileSync(file, 'utf8'));
  } catch {
    console.warn('[TeamDeepseek] Cannot read team configuration. Using standard defaults.');
    return;
  }
  store.set(APP_CONFIG_KEY, buildTeamDeepseekConfig(team));
}
