import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { checkWorkBotAccount } from '../scripts/check-workbot-account.mjs';

const transport = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: transport.lookup }));
vi.mock('node:https', () => ({ request: transport.request }));

const origin = 'https://accounts.workbot-ci.com';
const ipv4 = { address: '93.184.216.34', family: 4 };
const ipv6 = { address: '2606:4700:4700::1111', family: 6 };
const clearCookie = 'wb_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Secure';

function response(statusCode: number, body: unknown, cookies: string[] = []) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': cookies },
    body: JSON.stringify(body),
  };
}

function replies() {
  return [
    response(200, { user: null, model: '', releases: [] }),
    response(400, { error: 'invalid' }),
    response(400, { error: 'invalid' }),
    response(200, { ok: true }, [clearCookie]),
  ];
}

let pending: ReturnType<typeof replies>;
const bodies: (string | undefined)[] = [];
beforeEach(() => {
  bodies.length = 0;
  pending = replies();
  transport.lookup.mockImplementation((_host, _options, done) => done(null, [ipv4, ipv6]));
  transport.request.mockImplementation((url, options) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end(body?: string) {
        bodies.push(body);
        options.lookup(new URL(url).hostname, { all: true }, (error: Error | null) => {
          if (error) return req.emit('error', error);
          const reply = pending.shift()!;
          const stream = Readable.from([Buffer.from(reply.body)]);
          req.emit('response', Object.assign(stream, reply));
        });
      },
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test.each([origin, origin + '/workbot'])('checks anonymous state, empty forms and logout at %s', async base => {
  if (base !== origin) pending[3].headers['set-cookie'] = [clearCookie.replace('Path=/', 'Path=/workbot/')];
  await checkWorkBotAccount(base);
  expect(pending).toHaveLength(0);
  expect(bodies).toEqual([undefined, '{}', '{}', '{}']);
  expect(transport.lookup).toHaveBeenCalledWith(new URL(origin).hostname, expect.objectContaining({ all: true }), expect.any(Function));
  expect(transport.request.mock.calls.map(([url, options]) => [url, options.method, options.headers])).toEqual([
    [base + '/api/state', 'GET', {}],
    ...['login', 'register', 'logout'].map(action => [
      base + '/api/' + action, 'POST', { Origin: origin, 'X-WorkBot': '1', 'Content-Type': 'application/json' },
    ]),
  ]);
});

test('rejects a site-wide session cookie on a shared domain', async () => {
  await expect(checkWorkBotAccount(origin + '/workbot')).rejects.toThrow('preflight failed at /api/logout');
});

test.each([undefined, '', 'http://accounts.workbot-ci.com', 'https://127.0.0.1', 'https://host.github.io'])(
  'rejects missing or non-public origins before connecting (%s)', async value => {
    await expect(checkWorkBotAccount(value)).rejects.toThrow('WORKBOT_PUBLIC_ACCOUNT_ORIGIN');
    expect(transport.request).not.toHaveBeenCalled();
  },
);

test.each([
  '127.0.0.1', '10.1.2.3', '169.254.169.254', '172.31.0.5', '192.168.0.1', '100.64.0.1',
  '::1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '2001:db8::1',
])('rejects mixed public and non-public DNS answers (%s)', async address => {
  transport.lookup.mockImplementation((_host, _options, done) => {
    done(null, [ipv4, { address, family: address.includes(':') ? 6 : 4 }]);
  });
  await expect(checkWorkBotAccount(origin)).rejects.toThrow('/api/state');
  expect(pending).toHaveLength(4);
});

test.each([
  [0, response(302, {})],
  [0, response(200, { user: null, model: '', releases: [] }, ['wb_session=unexpected'])],
  [0, response(200, { user: null })],
  [0, response(200, { user: { id: 1 }, model: '', releases: [] })],
  [1, response(400, { error: 'origin' })],
  [2, response(200, { ok: true })],
  [3, response(200, { ok: true })],
  [3, response(200, { ok: true }, ['wb_session=; Max-Age=0'])],
] as const)('stops on an unexpected response at step %i', async (index, reply) => {
  pending[index] = reply;
  await expect(checkWorkBotAccount(origin)).rejects.toThrow('preflight failed');
  expect(transport.request).toHaveBeenCalledTimes(index + 1);
});

test('rejects an HTML fallback and never reports response content', async () => {
  pending[0].headers['content-type'] = 'text/html';
  pending[0].body = '<html>private response</html>';
  await expect(checkWorkBotAccount(origin)).rejects.toThrow(/^WorkBot account preflight failed at \/api\/state$/);
});

test('uses a bounded timeout and does not report transport error details', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  transport.request.mockImplementation((_url, { signal }) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end: () => signal.addEventListener('abort', () => req.emit('error', new Error('private details'))),
    });
  });
  const controller = new AbortController();
  timeout.mockReturnValue(controller.signal);
  const result = checkWorkBotAccount(origin);
  controller.abort();
  await expect(result).rejects.toThrow(/^WorkBot account preflight failed at \/api\/state$/);
  expect(timeout).toHaveBeenCalledWith(12_000);
});
