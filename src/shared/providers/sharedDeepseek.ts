/** Distinct from the user's own DeepSeek provider, including when the model names match. */
export const SHARED_DEEPSEEK_MODEL_ID = 'workbot-shared-deepseek-v4.1-flash';
export const SHARED_DEEPSEEK_MODEL_NAME = 'deepseek-v4.1-flash';
const CHAT_PATH = '/api/workbot/v1/chat/completions';

/** Only the release operator can pin a trusted WorkBot backend, never a provider setting. */
export function sharedDeepseekEndpointForOrigin(origin: string): string | null {
  const parsed = URL.parse(origin);
  return parsed?.protocol === 'https:' && parsed.origin === origin
    ? origin + CHAT_PATH
    : null;
}

export function isSharedDeepseekEndpoint(url: string): boolean {
  const parsed = URL.parse(url);
  return !!parsed && sharedDeepseekEndpointForOrigin(parsed.origin) === url;
}
