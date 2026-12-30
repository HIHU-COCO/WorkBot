import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Model } from './actions.ts';

export const sharedChatPath = '/api/workbot/v1/chat/completions';
const sharedModelName = 'deepseek-v4.1-flash';
const source = { Desktop: 'desktop', Environment: 'environment' } as const;

export interface SharedDeepseekConfig {
  model: Model;
  allowHttpUpstream: boolean;
}

// Open only the operator's profile, on explicit opt-in. Never export the database or read
// unrelated login, chat, or provider data. The release build does not import this module.
function readDesktopProvider(appData: string | undefined) {
  if (!appData) throw new Error('Missing APPDATA');
  const db = new DatabaseSync(join(appData, 'LobsterAI', 'lobsterai.sqlite'), { readOnly: true });
  try {
    const row = db.prepare(`
      SELECT json_extract(value, '$.providers.deepseek.baseUrl') AS baseUrl,
             json_extract(value, '$.providers.deepseek.apiKey') AS apiKey
      FROM kv WHERE key = 'app_config'
        AND json_extract(value, '$.providers.deepseek.enabled') = 1
    `).get();
    return { baseUrl: row?.baseUrl, apiKey: row?.apiKey };
  } finally {
    db.close();
  }
}

export function loadSharedDeepseekConfig(env: NodeJS.ProcessEnv): SharedDeepseekConfig | undefined {
  const mode = env.WORKBOT_SHARED_DEEPSEEK_SOURCE;
  if (!mode) return undefined;
  if (mode !== source.Desktop && mode !== source.Environment) {
    throw new Error('WORKBOT_SHARED_DEEPSEEK_SOURCE must be desktop or environment');
  }
  const allowHttpUpstream = env.WORKBOT_SHARED_ALLOW_HTTP_UPSTREAM === '1';
  try {
    const { baseUrl, apiKey } = mode === source.Desktop
      ? readDesktopProvider(env.APPDATA)
      : { baseUrl: env.WORKBOT_SHARED_DEEPSEEK_BASE_URL, apiKey: env.WORKBOT_SHARED_DEEPSEEK_KEY };
    if (typeof baseUrl !== 'string' || typeof apiKey !== 'string' || !/^[!-~]+$/.test(apiKey.trim())) {
      throw new Error();
    }
    const url = URL.parse(baseUrl.trim());
    if (!url || url.username || url.password || /[?#]/.test(url.href)
      || (url.protocol !== 'https:' && !(allowHttpUpstream && url.protocol === 'http:'))) {
      throw new Error();
    }
    url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '') + '/chat/completions';
    return { model: { endpoint: url.href, key: apiKey.trim(), name: sharedModelName }, allowHttpUpstream };
  } catch {
    // Database, URL and JSON errors can carry secrets. Never log their input.
    throw new Error('Shared DeepSeek requires an enabled provider, an HTTPS base URL and a valid API key');
  }
}
