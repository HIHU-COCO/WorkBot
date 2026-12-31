import { createServer, request, type Server } from 'node:http';

import { afterEach, expect, test, vi } from 'vitest';

import { createSharedDeepseekHandler } from './sharedDeepseek.ts';
import { RequestError, type Store } from './store.ts';

const model = { name: 'deepseek-v4.1-flash', endpoint: 'https://model.test/v1/chat/completions', key: 'fixture-gateway-key' };
const profile = 'https://lobsterai-server.youdao.com/api/user/profile';
const chat = { model: 'workbot-shared-deepseek-v4.1-flash', messages: [{ role: 'user', content: 'Hi' }] };
const bearer = 'Bearer fixture-session';
const account = () => Response.json({ code: 0, data: { userId: 8 } });
const choices = [{ message: { content: 'OK', role: 'assistant' } }];
let server: Server;
afterEach(() => {
  server?.close();
  server?.closeAllConnections();
});

async function serve(fetcher: typeof fetch, store?: Pick<Store, 'owner'>) {
  const handle = createSharedDeepseekHandler(model, fetcher, { store });
  server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      res.statusCode = error instanceof RequestError ? error.status : 500;
      res.end(String(error));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('missing port');
  return (body: object = chat, auth: string | Record<string, string> = bearer, signal?: AbortSignal) =>
    fetch('http://127.0.0.1:' + address.port + '/api/workbot/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(typeof auth === 'string' ? { authorization: auth, cookie: 'wb_session=untrusted', 'x-api-key': 'client-supplied' } : auth),
      },
      body: JSON.stringify(body),
      signal,
    });
}

test('rejects duplicate credentials even when Node would discard the second value', async () => {
  const mock = vi.fn<typeof fetch>();
  const owner = vi.fn(() => 8);
  await serve(mock, { owner });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('missing port');
  for (const [header, value] of [['Authorization', bearer], ['X-WorkBot-Session', 'a'.repeat(43)]]) {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      request({
        host: '127.0.0.1', port: address.port, method: 'POST',
        headers: { 'Content-Type': 'application/json', [header]: [value, value] },
      }, res => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject).end(JSON.stringify(chat));
    });
    expect(status).toBe(401);
  }
  expect(owner).not.toHaveBeenCalled();
  expect(mock).not.toHaveBeenCalled();
});

test('limits each WorkBot user across sessions without sharing the legacy issuer quota', async () => {
  const mock = vi.fn<typeof fetch>(async url => url === profile ? account() : Response.json({ choices }));
  const send = await serve(mock, { owner: session => session.startsWith('c') ? 9 : 8 });
  const local = (value: string) => send(chat, { 'X-WorkBot-Session': value.repeat(43) });
  for (let i = 0; i < 30; i++) expect((await local('a')).status).toBe(200);
  expect((await local('b')).status).toBe(429);
  expect((await local('c')).status).toBe(200);
  expect(mock.mock.calls.every(([url]) => url === model.endpoint)).toBe(true);
  expect((await send()).status).toBe(200);
});

test('requires a live desktop profile, not a website cookie or a self-reported identity', async () => {
  const mock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('denied', { status: 401 }))
    .mockResolvedValueOnce(Response.json({ code: 19, data: { id: 'x' } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: {} }))
    .mockResolvedValueOnce(new Response('bad upstream', { status: 503 }));
  const send = await serve(mock);
  expect((await send(chat, '')).status).toBe(401);
  expect((await send(chat, 'Basic abc')).status).toBe(401);
  expect(mock).not.toHaveBeenCalled();
  for (const status of [401, 401, 401, 502]) expect((await send()).status).toBe(status);
  expect(mock.mock.calls.map(([url]) => url)).toEqual(Array(4).fill(profile));
});

test('pins the endpoint, separates credentials, caps tokens, preserves tools and drops provider headers', async () => {
  const mock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(account())
    .mockResolvedValueOnce(Response.json({ choices }, { headers: { 'set-cookie': 'private' } }));
  const send = await serve(mock);
  const tools = [{ type: 'function', function: { name: 'read' } }];
  const response = await send({ ...chat, tools, max_completion_tokens: 100000 });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ choices });
  expect(response.headers.has('set-cookie')).toBe(false);
  expect(mock.mock.calls).toHaveLength(2);
  const [[authUrl, auth], [url, init]] = mock.mock.calls;
  expect(authUrl).toBe(profile);
  expect(auth).toMatchObject({ method: 'GET', redirect: 'error' });
  expect(Object.fromEntries(new Headers(auth?.headers))).toEqual({ authorization: bearer });
  expect(url).toBe(model.endpoint);
  expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
    authorization: 'Bearer ' + model.key, 'content-type': 'application/json',
  });
  expect(JSON.parse(String(init?.body))).toEqual({ ...chat, model: model.name, tools, max_tokens: 8192 });
});

test('validates routes, model, cost limits and size before contacting either service', async () => {
  const mock = vi.fn<typeof fetch>();
  const send = await serve(mock);
  for (const override of [
    { model: 'arbitrary' }, { endpoint: 'https://bad.test' }, { provider: 'other' },
    { n: 2 }, { max_tokens: -1 }, { stream: 'yes' }, { messages: [] },
    { max_tokens: 1, max_completion_tokens: 2 }, { tools: [{ type: 'web_search' }] },
  ]) expect((await send({ ...chat, ...override })).status).toBe(400);
  expect((await send({ ...chat, messages: [{ content: 'x'.repeat(4 * 1024 * 1024) }] })).status).toBe(413);
  expect(mock).not.toHaveBeenCalled();
  for (const endpoint of ['https://host.test/v1/models', 'http://host.test/chat/completions', 'https://host.test/chat/completions?route=x']) {
    expect(() => createSharedDeepseekHandler({ ...model, endpoint })).toThrow();
  }
  expect(() => createSharedDeepseekHandler({ ...model, name: 'other' })).toThrow();
  expect(() => createSharedDeepseekHandler(
    { ...model, endpoint: 'http://host.test/chat/completions' },
    mock,
    { allowHttpUpstream: true },
  )).not.toThrow();
});

test('SSE preserves streamed tool calls and usage across fragmented CRLF frames', async () => {
  const delta = { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'read', arguments: '{}' } }] } }] };
  const usage = { choices: [], usage: { total_tokens: 30 } };
  const frames = [JSON.stringify(delta), JSON.stringify(usage), '[DONE]'];
  const source = new ReadableStream({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(Buffer.from('data: ' + frame + '\r'));
        controller.enqueue(Buffer.from('\n\r\n'));
      }
      controller.close();
    },
  });
  const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(account()).mockResolvedValueOnce(
    new Response(source, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
  );
  const send = await serve(mock);
  const response = await send({ ...chat, model: model.name, stream: true, stream_options: { include_usage: true } });
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  expect(await response.text()).toBe(frames.map(frame => 'data: ' + frame + '\n\n').join(''));
});

test('upstream failures and credential echoes cannot reach the client as JSON or SSE', async () => {
  const mock = vi.fn<typeof fetch>();
  const send = await serve(mock);
  const error = { error: { message: model.key } };
  for (const response of [
    Response.json(error, { status: 401 }), Response.json(error),
    Response.json({ choices, debug: model.key }),
    new Response('data: ' + JSON.stringify(error) + '\n\n', { headers: { 'content-type': 'text/event-stream' } }),
  ]) {
    mock.mockResolvedValueOnce(account()).mockResolvedValueOnce(response);
    const result = await send({ ...chat, stream: response.headers.get('content-type') === 'text/event-stream' });
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain(model.key);
  }
});

test('timeouts are sanitized and never reused as login or provider errors', async () => {
  const timeout = new DOMException(model.key, 'TimeoutError');
  const mock = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(timeout)
    .mockResolvedValueOnce(account())
    .mockRejectedValueOnce(timeout);
  const send = await serve(mock);
  for (let i = 0; i < 2; i++) {
    const result = await send();
    expect(result.status).toBe(504);
    expect(await result.text()).not.toContain(model.key);
  }
  expect(mock.mock.calls.map(([url]) => url)).toEqual([profile, profile, model.endpoint]);
});

test('per-account limits survive token changes and release active slots on cancellation', async () => {
  const pending: AbortSignal[] = [];
  const mock = vi.fn<typeof fetch>(async (url, options) => {
    if (url === profile) return account();
    if (pending.length >= 2) return Response.json({ choices });
    const signal = options!.signal!;
    pending.push(signal);
    return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  const send = await serve(mock);
  const cancel = new AbortController();
  const calls = Promise.allSettled([send(chat, bearer, cancel.signal), send(chat, bearer, cancel.signal)]);
  await vi.waitFor(() => expect(pending).toHaveLength(2));
  expect((await send(chat, 'Bearer other-session')).status).toBe(429);
  cancel.abort();
  await calls;
  await vi.waitFor(() => expect(pending.every(signal => signal.aborted)).toBe(true));
  expect((await send()).status).toBe(200);
  for (let i = 0; i < 29; i++) await send(chat, 'Bearer session-' + i);
  expect((await send()).status).toBe(429);
});
