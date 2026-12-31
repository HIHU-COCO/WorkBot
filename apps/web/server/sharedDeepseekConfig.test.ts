import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, expect, test, vi } from 'vitest';

import { createSite } from './main.ts';
import { loadSharedDeepseekConfig, sharedChatPath } from './sharedDeepseekConfig.ts';
import { Store } from './store.ts';

const root = () => mkdtempSync(join(tmpdir(), 'workbot-relay-test-'));
const dirs: string[] = [];
const fakeKey = 'operator-fixture';
const upstream = 'https://model.example.test/v1/chat/completions';
const env = {
  WORKBOT_SHARED_DEEPSEEK_SOURCE: 'environment',
  WORKBOT_SHARED_DEEPSEEK_BASE_URL: upstream,
  WORKBOT_SHARED_DEEPSEEK_KEY: fakeKey,
};

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('only reads an enabled DeepSeek entry from the operator profile on explicit opt-in', () => {
  const dir = root();
  dirs.push(dir);
  const folder = join(dir, 'WorkBot');
  mkdirSync(folder);
  const db = new DatabaseSync(join(folder, 'lobsterai.sqlite'));
  const desktop = { APPDATA: dir, WORKBOT_SHARED_DEEPSEEK_SOURCE: 'desktop' };
  try {
    db.exec('CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const save = (enabled: boolean) => db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(
      'app_config', JSON.stringify({
        providers: {
          deepseek: { baseUrl: 'https://model.example.test/v1/', apiKey: fakeKey, enabled },
          other: { apiKey: 'unrelated' },
        },
      }),
    );
    save(false);
    expect(loadSharedDeepseekConfig({ APPDATA: dir })).toBeUndefined();
    expect(() => loadSharedDeepseekConfig(desktop)).toThrow('enabled provider');
    save(true);
    expect(loadSharedDeepseekConfig(desktop)).toEqual({
      model: { endpoint: upstream, name: 'deepseek-v4.1-flash', key: fakeKey },
      allowHttpUpstream: false,
    });
  } finally {
    db.close();
  }
  // Never fall back to the original client's enabled provider.
  renameSync(folder, join(dir, 'LobsterAI'));
  expect(() => loadSharedDeepseekConfig(desktop)).toThrow();
});

test('fails closed on missing or malformed settings without including secrets in errors', () => {
  expect(loadSharedDeepseekConfig(env)?.model.endpoint).toBe(upstream);
  const http = { ...env, WORKBOT_SHARED_DEEPSEEK_BASE_URL: 'http://example.test/v1' };
  expect(() => loadSharedDeepseekConfig(http)).toThrow('HTTPS');
  expect(loadSharedDeepseekConfig({ ...http, WORKBOT_SHARED_ALLOW_HTTP_UPSTREAM: '1' })
    ?.model.endpoint).toBe('http://example.test/v1/chat/completions');
  for (const value of ['', 'ftp://example.test', 'https://user:password@example.test', upstream + '?key=' + fakeKey]) {
    expect(() => loadSharedDeepseekConfig({ ...env, WORKBOT_SHARED_DEEPSEEK_BASE_URL: value }))
      .toThrow(/^Shared DeepSeek requires an enabled provider, an HTTPS base URL and a valid API key$/);
  }
  expect(() => loadSharedDeepseekConfig({ ...env, WORKBOT_SHARED_DEEPSEEK_KEY: '' })).toThrow();
});

test.each([false, true])('only advertises the relay to signed-in users and requires explicit credentials (enabled=%s)', async enabled => {
  const dir = root();
  dirs.push(dir);
  const store = new Store(dir);
  const remote = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 0, data: { userId: 123 } }))
    .mockImplementation(async () => Response.json({ choices: [{ message: { content: 'OK' } }] }));
  vi.stubGlobal('fetch', remote);
  const server = createSite(store, { sharedDeepseek: enabled ? loadSharedDeepseekConfig(env) : undefined });
  vi.unstubAllGlobals();
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing test port');
    const base = 'http://127.0.0.1:' + addr.port;
    const state = await (await fetch(base + '/api/state')).text();
    expect(state).not.toContain(fakeKey);
    expect(JSON.parse(state).model).toBe('');
    expect(JSON.parse(state)).not.toHaveProperty('sharedDeepseek');
    const signup = await fetch(base + '/api/register', {
      method: 'POST',
      headers: { Origin: base, 'X-WorkBot': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'fixture', email: 'desktop@example.test', password: 'fixture-password' }),
    });
    const cookie = signup.headers.get('set-cookie')!.split(';')[0];
    const session = cookie.slice('wb_session='.length);
    const readState = async () => (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json();
    const signedIn = await readState();
    expect(signedIn).toHaveProperty('user.name', 'fixture');
    if (enabled) expect(signedIn).toHaveProperty('sharedDeepseek', true);
    else expect(signedIn).not.toHaveProperty('sharedDeepseek');
    expect(JSON.stringify(signedIn)).not.toContain(fakeKey);
    expect(JSON.stringify(signedIn)).not.toContain(session);

    const post = (headers: Record<string, string>) => fetch(base + sharedChatPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ model: 'workbot-shared-deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hello' }] }),
    });
    const bearer = { Authorization: 'Bearer test-session' };
    const desktop = { 'X-WorkBot-Session': session };
    const invalid: Record<string, string>[] = [
      { Cookie: cookie }, { ...bearer, ...desktop }, { ...bearer, 'X-WorkBot-Session': '' },
      { 'X-WorkBot-Session': 'bad' }, { 'X-WorkBot-Session': 'x'.repeat(43) },
      { 'X-WorkBot-Session': session + ', ' + session },
    ];
    for (const headers of invalid) expect((await post(headers)).status).toBe(enabled ? 401 : 404);
    expect(remote).not.toHaveBeenCalled();
    const reply = await post(bearer);
    expect(reply.status).toBe(enabled ? 200 : 404);
    expect(remote).toHaveBeenCalledTimes(enabled ? 2 : 0);
    const localReply = await post(desktop);
    expect(localReply.status).toBe(enabled ? 200 : 404);
    if (enabled) {
      expect(await reply.text()).toContain('OK');
      expect(remote.mock.calls[1][0]).toBe(upstream);
      expect(await localReply.text()).toContain('OK');
      const [url, init] = remote.mock.calls[2];
      expect(url).toBe(upstream);
      expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
        authorization: 'Bearer ' + fakeKey, 'content-type': 'application/json',
      });
      expect(String(init?.body)).not.toContain(session);
    }
    store.db.exec('UPDATE sessions SET expires = 0');
    expect(await readState()).not.toHaveProperty('sharedDeepseek');
    expect((await post(desktop)).status).toBe(enabled ? 401 : 404);
    expect(remote).toHaveBeenCalledTimes(enabled ? 3 : 0);
  } finally {
    server.closeAllConnections();
    server.close();
    store.db.close();
  }
});
