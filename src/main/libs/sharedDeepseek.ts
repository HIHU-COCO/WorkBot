import { isSharedDeepseekEndpoint } from '../../shared/providers/sharedDeepseek';
import { getServerApiBaseUrl } from './endpoints';

declare const __WORKBOT_SHARED_DEEPSEEK_ENDPOINT__: string | null;

/** Never route enterprise, test or development identities to the production relay. */
export function getSharedDeepseekEndpoint(): string | null {
  const endpoint = typeof __WORKBOT_SHARED_DEEPSEEK_ENDPOINT__ === 'string'
    ? __WORKBOT_SHARED_DEEPSEEK_ENDPOINT__
    : null;
  if (!endpoint || !isSharedDeepseekEndpoint(endpoint)) return null;
  return getServerApiBaseUrl() === 'https://lobsterai-server.youdao.com' ? endpoint : null;
}
