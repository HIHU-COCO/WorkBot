import { afterEach, expect, test, vi } from 'vitest';

import { getServerApiBaseUrl } from './endpoints';
import { getSharedDeepseekEndpoint } from './sharedDeepseek';

vi.mock('./endpoints', () => ({ getServerApiBaseUrl: vi.fn() }));

const pin = '__WORKBOT_SHARED_DEEPSEEK_ENDPOINT__';
const endpoint = 'https://workbot.example.test/api/workbot/v1/chat/completions';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

test('a runtime environment override cannot enable the relay on an unconfigured desktop', () => {
  vi.stubEnv('WORKBOT_SHARED_API_ORIGIN', 'https://other.example.test');
  vi.mocked(getServerApiBaseUrl).mockReturnValue('https://lobsterai-server.youdao.com');
  expect(getSharedDeepseekEndpoint()).toBeNull();
  vi.stubGlobal(pin, endpoint);
  expect(getSharedDeepseekEndpoint()).toBe(endpoint);
});

test('rejects test sessions, developer auth overrides and malformed pins', () => {
  vi.stubGlobal(pin, endpoint);
  for (const origin of ['https://test-auth.example.test', 'http://127.0.0.1:9000']) {
    vi.mocked(getServerApiBaseUrl).mockReturnValue(origin);
    expect(getSharedDeepseekEndpoint()).toBeNull();
  }
  vi.mocked(getServerApiBaseUrl).mockReturnValue('https://lobsterai-server.youdao.com');
  vi.stubGlobal(pin, endpoint + '?redirect=1');
  expect(getSharedDeepseekEndpoint()).toBeNull();
});
