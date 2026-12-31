import { net } from 'electron';
import { afterEach, expect, test, vi } from 'vitest';

import { AuthRefreshOutcome } from '../../shared/auth/constants';
import { SHARED_DEEPSEEK_MODEL_ID } from '../../shared/providers/sharedDeepseek';
import {
  configureModelGateway,
  dispatchModelGatewayRequest,
  getOpenClawTokenProxyTraceStats,
  type OpenClawTokenProxyConfig,
  stopOpenClawTokenProxy,
} from './openclawTokenProxy';

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }));

const url = 'https://workbot.example/api/workbot/v1/chat/completions';
const chat = '/v1/chat/completions';
const traceId = '1234567890abcdef1234567890abcdef';
const body = JSON.stringify({
  model: SHARED_DEEPSEEK_MODEL_ID,
  stream: true,
  messages: [{ role: 'user', content: 'test' }],
  tools: [{ type: 'function', function: { name: 'read' } }],
});

function configure(options: Partial<OpenClawTokenProxyConfig> = {}) {
  const config = {
    getAuthTokens: () => ({ accessToken: 'current', refreshToken: 'never-send' }),
    getServerBaseUrl: () => 'https://plan.example',
    getSessionKey: () => 'owner',
    getSharedDeepseekEndpoint: () => url,
    getClientVersion: () => 'test',
    getAccountContextHeaders: () => ({ 'x-account': 'private' }),
    refreshToken: vi.fn(async () => ({ outcome: AuthRefreshOutcome.Success, accessToken: 'new' })),
    onServerRequestFinished: vi.fn(),
    observeRequest: vi.fn(),
    onRequestFinished: vi.fn(),
    ...options,
  };
  configureModelGateway(config);
  return config;
}

afterEach(() => {
  stopOpenClawTokenProxy();
  vi.mocked(net.fetch).mockReset();
});

test.each([chat, '/llm/v1/lobsterai-server/chat/completions', '/v1/lobster/v1/chat/completions'])(
  'uses only the configured WorkBot relay for %s and streams tool calls without plan billing',
  async path => {
    const config = configure();
    const sse = 'data: {"choices":[{"delta":{"tool_calls":[]}}]}\n\ndata: [DONE]\n\n';
    vi.mocked(net.fetch).mockResolvedValue(new Response(sse, {
      headers: { 'content-type': 'text/event-stream', 'set-cookie': 'private', 'x-provider': 'private' },
    }));
    const response = await dispatchModelGatewayRequest(path, {
      body,
      headers: {
        authorization: 'Bearer client', cookie: 'unused', 'x-api-key': 'unused',
        'x-lobsterai-session': 'private', traceparent: `00-${traceId}-1234567890abcdef-01`,
      },
    });
    expect(await response.text()).toBe(sse);
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(response.headers.has('x-provider')).toBe(false);
    expect(net.fetch).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
      method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { Authorization: 'Bearer current', 'Content-Type': 'application/json' },
    }));
    expect(new TextDecoder().decode(vi.mocked(net.fetch).mock.calls[0][1]?.body as Uint8Array)).toBe(body);
    expect(getOpenClawTokenProxyTraceStats(traceId)).toBeNull();
    expect(config.observeRequest).not.toHaveBeenCalled();
    expect(config.onRequestFinished).not.toHaveBeenCalled();
    expect(config.onServerRequestFinished).not.toHaveBeenCalled();
  },
);

test.each([null, 'http://relay.example/api/workbot/v1/chat/completions', url + '?to=other', 'https://other.example/'])(
  'does not fall back to the plan when the shared endpoint is absent or invalid: %s',
  async endpoint => {
    configure({ getSharedDeepseekEndpoint: () => endpoint });
    const response = await dispatchModelGatewayRequest(chat, { body });
    expect(response.status).toBe(503);
    expect(net.fetch).not.toHaveBeenCalled();
  },
);

test.each(['off', 'low', 'high', 'max'])('translates %s for the WorkBot relay and preserves tools and streaming', async level => {
  const requestWorkBotShared = vi.fn(async (_url: string, _bytes: Uint8Array) => new Response('ok'));
  configure({ getAuthTokens: () => null, requestWorkBotShared });
  const original = JSON.parse(body);
  const assistant = { role: 'assistant', content: 'done', reasoning_content: 'previous' };
  const response = await dispatchModelGatewayRequest(chat, {
    body: JSON.stringify({
      ...original, messages: [...original.messages, assistant],
      lobsterai_options: { version: 1, thinking: { level } },
      thinking: { type: 'enabled' }, reasoning: { effort: 'xhigh' }, reasoning_effort: 'xhigh',
    }),
  });
  expect(await response.text()).toBe('ok');
  const sent = JSON.parse(new TextDecoder().decode(requestWorkBotShared.mock.calls[0][1]));
  expect(sent).toEqual({
    ...original,
    messages: [...original.messages, level === 'off' ? { role: 'assistant', content: 'done' } : assistant],
    thinking: { type: level === 'off' ? 'disabled' : 'enabled' },
    ...(level === 'off' ? {} : { reasoning_effort: level }),
  });
  expect(net.fetch).not.toHaveBeenCalled();
});

test.each([null, { version: 2, thinking: { level: 'high' } }, { version: 1, thinking: { level: 'medium' } }])(
  'rejects invalid shared thinking options locally: %j', async options => {
    configure();
    const response = await dispatchModelGatewayRequest(chat, {
      body: JSON.stringify({ ...JSON.parse(body), lobsterai_options: options }),
    });
    expect(response.status).toBe(400);
    expect(net.fetch).not.toHaveBeenCalled();
  },
);

test('fails closed without a signed-in account even if a stale token remains', async () => {
  configure({ getSessionKey: () => null });
  expect((await dispatchModelGatewayRequest(chat, { body })).ok).toBe(false);
  configure({ getAuthTokens: () => null });
  expect((await dispatchModelGatewayRequest(chat, { body })).ok).toBe(false);
  expect(net.fetch).not.toHaveBeenCalled();
});

test.each(['/v1/messages', '/v1/github-copilot/chat/completions', '/v1/chat/completions?route=other'])(
  'rejects unsupported routes for the reserved model: %s',
  async path => {
    configure({ resolveOAuthProviderUpstream: id => id === 'github-copilot'
      ? { baseUrl: 'https://oauth.example', headers: {} } : null });
    expect((await dispatchModelGatewayRequest(path, { body })).ok).toBe(false);
    expect(net.fetch).not.toHaveBeenCalled();
  },
);

test('uses the native WorkBot session exclusively for the reserved model, without legacy tokens', async () => {
  const sse = 'data: [DONE]\n\n';
  const relay = vi.fn<NonNullable<OpenClawTokenProxyConfig['requestWorkBotShared']>>()
    .mockResolvedValueOnce(new Response(sse, { headers: { 'content-type': 'text/event-stream', 'set-cookie': 'private' } }))
    .mockResolvedValueOnce(new Response('expired', { status: 401 }));
  const config = configure({ getAuthTokens: () => null, getServerBaseUrl: () => '', requestWorkBotShared: relay });
  const response = await dispatchModelGatewayRequest(chat, { body, headers: { authorization: 'Bearer ignored' } });
  expect(await response.text()).toBe(sse);
  expect(response.headers.has('set-cookie')).toBe(false);
  expect(relay).toHaveBeenCalledExactlyOnceWith(url, new TextEncoder().encode(body), expect.any(AbortSignal));
  expect((await dispatchModelGatewayRequest(chat, { body })).status).toBe(401);
  expect((await dispatchModelGatewayRequest(chat, { body: '{"model":"plan"}' })).ok).toBe(false);
  expect((await dispatchModelGatewayRequest('/v1/messages', { body })).ok).toBe(false);
  configure({ ...config, getSessionKey: () => null });
  expect((await dispatchModelGatewayRequest(chat, { body })).ok).toBe(false);
  expect(relay).toHaveBeenCalledTimes(2);
  expect(config.refreshToken).not.toHaveBeenCalled();
  expect(net.fetch).not.toHaveBeenCalled();
});

test('retries a 401 at the same endpoint with only the refreshed login token', async () => {
  const config = configure();
  vi.mocked(net.fetch)
    .mockResolvedValueOnce(new Response('expired', { status: 401 }))
    .mockResolvedValueOnce(Response.json({ choices: [] }));
  const response = await dispatchModelGatewayRequest(chat, { body });
  expect(await response.json()).toEqual({ choices: [] });
  expect(config.refreshToken).toHaveBeenCalledOnce();
  expect(vi.mocked(net.fetch).mock.calls.map(([target, init]) => [target, new Headers(init?.headers).get('authorization')]))
    .toEqual([[url, 'Bearer current'], [url, 'Bearer new']]);
});

test('never replays a request with another account after a switch', async () => {
  let session = 'first';
  configure({
    getSessionKey: () => session,
    refreshToken: async () => {
      session = 'second';
      return { outcome: AuthRefreshOutcome.Success, accessToken: 'different' };
    },
  });
  vi.mocked(net.fetch).mockResolvedValueOnce(new Response('expired', { status: 401 }));
  expect((await dispatchModelGatewayRequest(chat, { body })).status).toBe(409);
  expect(net.fetch).toHaveBeenCalledOnce();
});

test('a personally configured DeepSeek model does not select the shared endpoint', async () => {
  configure();
  vi.mocked(net.fetch).mockResolvedValueOnce(Response.json({ choices: [] }));
  await dispatchModelGatewayRequest(chat, { body: JSON.stringify({ model: 'deepseek-v4.1-flash' }) });
  expect(net.fetch).toHaveBeenCalledWith('https://plan.example/api/proxy/v1/chat/completions', expect.anything());
});

test('a disabled relay cannot be retried with a fresh account token or fall back to the plan', async () => {
  let enabled = true;
  configure({
    getSharedDeepseekEndpoint: () => enabled ? url : null,
    refreshToken: async () => {
      enabled = false;
      return { outcome: AuthRefreshOutcome.Success, accessToken: 'new' };
    },
  });
  vi.mocked(net.fetch).mockResolvedValueOnce(new Response('expired', { status: 401 }));
  expect((await dispatchModelGatewayRequest(chat, { body })).ok).toBe(false);
  expect(net.fetch).toHaveBeenCalledOnce();
});

test('cancels the relay stream when the active account changes before the next chunk', async () => {
  let session = 'first';
  configure({ getSessionKey: () => session });
  let remote!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { remote = controller; },
    cancel,
  });
  vi.mocked(net.fetch).mockResolvedValueOnce(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
  const response = await dispatchModelGatewayRequest(chat, { body });
  session = 'second';
  remote.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
  expect(await response.text()).toBe('');
  expect(cancel).toHaveBeenCalledOnce();
});
