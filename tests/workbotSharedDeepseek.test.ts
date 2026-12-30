import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { net } from 'electron';
import { expect, test, vi } from 'vitest';

import { createSite } from '../apps/web/server/main';
import { loadSharedDeepseekConfig } from '../apps/web/server/sharedDeepseekConfig';
import { Store } from '../apps/web/server/store';
import {
  configureModelGateway,
  dispatchModelGatewayRequest,
  stopOpenClawTokenProxy,
} from '../src/main/libs/openclawTokenProxy';
import { withSharedDeepseek } from '../src/main/libs/sharedDeepseekCatalog';
import { sharedDeepseekEndpointForOrigin } from '../src/shared/providers/sharedDeepseek';

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }));

test('two signed-in desktop accounts share the operator model through the HTTP service, then sign out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'workbot-shared-model-'));
  const store = new Store(dir);
  const pinned = sharedDeepseekEndpointForOrigin('https://workbot.example.test')!;
  const upstream = 'https://model.example.test/v1/chat/completions';
  const accounts: string[] = [];
  const fetchLocal = globalThis.fetch;
  const outside = vi.fn<typeof fetch>(async (url, init) => {
    const bearer = new Headers(init?.headers).get('authorization')!;
    if (url === 'https://lobsterai-server.youdao.com/api/user/profile') {
      accounts.push(bearer);
      return Response.json({ code: 0, data: { userId: bearer.slice(7) } });
    }
    expect(url).toBe(upstream);
    expect(bearer).toBe('Bearer operator-test-key');
    expect(JSON.parse(String(init?.body)).model).toBe('deepseek-v4.1-flash');
    return new Response('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', outside);
  const server = createSite(store, { sharedDeepseek: loadSharedDeepseekConfig({
    WORKBOT_SHARED_DEEPSEEK_SOURCE: 'environment',
    WORKBOT_SHARED_DEEPSEEK_BASE_URL: upstream,
    WORKBOT_SHARED_DEEPSEEK_KEY: 'operator-test-key',
  }) });
  vi.unstubAllGlobals();
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    vi.mocked(net.fetch).mockImplementation(async (url, init) => {
      expect(url).toBe(pinned);
      return fetchLocal('http://127.0.0.1:' + address.port + new URL(String(url)).pathname, init as RequestInit);
    });
    let account: string | null = null;
    configureModelGateway({
      getAuthTokens: () => account ? { accessToken: account, refreshToken: 'never-send' } : null,
      getSessionKey: () => account,
      getServerBaseUrl: () => 'https://plan.example.test',
      getSharedDeepseekEndpoint: () => pinned,
      refreshToken: vi.fn(),
    });
    const model = withSharedDeepseek([], true)[0].modelId;
    const send = () => dispatchModelGatewayRequest('/llm/v1/lobsterai-server/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: 'Hi' }] }),
    });
    for (account of ['test-user-1', 'test-user-2']) {
      const result = await send();
      expect(result.status).toBe(200);
      const text = await result.text();
      expect(text).toContain('Hello');
      expect(text).toContain('[DONE]');
      expect(text).not.toContain('operator-test-key');
    }
    account = null;
    expect((await send()).ok).toBe(false);
    expect(accounts).toEqual(['Bearer test-user-1', 'Bearer test-user-2']);
    expect(outside).toHaveBeenCalledTimes(4);
  } finally {
    stopOpenClawTokenProxy();
    server.closeAllConnections();
    server.close();
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
