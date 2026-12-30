import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { Api, type State, trialCredits, welcomeCredits } from '../contract.ts';
import { createSite } from './main.ts';
import { digest, Store } from './store.ts';

const password = 'sample-long-pass';
const first = { email: 'first@example.test', name: 'first', password };
let dir: string, store: Store, server: Server, origin: string;
function listen(s: Server) {
  return new Promise<string>(resolve =>
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (typeof addr === 'object' && addr) resolve('http://127.0.0.1:' + addr.port);
    }),
  );
}
function client(base = origin) {
  let cookie = '';
  async function request(path: string, body?: object, source = base) {
    const result = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin: source, cookie, 'x-workbot': '1', 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const issued = result.headers.get('set-cookie');
    if (issued) cookie = issued.split(';')[0];
    return result;
  }
  return { request, state: async () => (await (await request(Api.state)).json()) as State };
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'workbot-web-test-'));
  store = new Store(dir);
  server = createSite(store);
  origin = await listen(server);
});
afterEach(() => {
  server.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('WorkBot web', () => {
  test('rejects foreign origins and guests, rotates sessions on password change', async () => {
    const a = client(),
      b = client();
    expect((await a.request(Api.trial, {})).status).toBe(401);
    expect((await a.request(Api.register, first, 'https://example.test')).status).toBe(403);
    const signup = await a.request(Api.register, first);
    expect(signup.headers.get('set-cookie')).toContain('HttpOnly');
    expect((await b.request(Api.register, first)).status).toBe(409);
    expect((await b.request(Api.login, first)).ok).toBe(true);
    expect(
      (await a.request(Api.password, { current: password, password: password + '2' })).ok,
    ).toBe(true);
    expect((await b.state()).user).toBeNull();
    expect((await a.state()).user?.email).toBe(first.email);
    expect((await b.request(Api.login, first)).status).toBe(401);
    await a.request(Api.logout, {});
    expect((await a.state()).user).toBeNull();
  }, 20000);
  test('keeps tasks and admin access isolated, enforces limits', async () => {
    const a = client(),
      b = client();
    await a.request(Api.register, first);
    await b.request(Api.register, { ...first, email: 'second@example.test' });
    for (let i = 0; i < 10; i++)
      expect((await a.request(Api.draft, { text: 'private' })).ok).toBe(true);
    expect((await a.request(Api.draft, { text: 'extra' })).status).toBe(400);
    const id = (await a.state()).user!.drafts[0].id;
    expect((await b.state()).user?.drafts).toHaveLength(0);
    expect((await b.request(Api.remove, { id })).status).toBe(404);
    expect((await b.request(Api.console)).status).toBe(403);
    expect((await b.request(Api.issue, { credits: 100, days: 1 })).status).toBe(403);
    expect((await a.request(Api.remove, { id })).ok).toBe(true);
    expect((await a.state()).user?.drafts).toHaveLength(9);
  }, 15000);
  test('single-use trial and redemption under concurrent requests persist on disk', async () => {
    const a = client();
    await a.request(Api.register, first);
    const trial = await Promise.all([a.request(Api.trial, {}), a.request(Api.trial, {})]);
    expect(trial.map(r => r.status).sort()).toEqual([200, 409]);
    store.db.prepare('UPDATE users SET admin=1').run();
    const { code } = (await (await a.request(Api.issue, { credits: 63, days: 5 })).json()) as {
      code: string;
    };
    const results = await Promise.all([
      a.request(Api.redeem, { code }),
      a.request(Api.redeem, { code }),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    const reopen = new Store(dir);
    const user = reopen.account(1);
    reopen.db.close();
    expect(user.credits).toBe(welcomeCredits + trialCredits + 63);
    expect(user.ledger).toHaveLength(3);
    expect((await a.request(Api.run, { text: 'hello' })).status).toBe(503);
    expect((await a.state()).user?.credits).toBe(user.credits);
  }, 12000);
  test('serves only listed packages and enforces removal', async () => {
    const a = client();
    await a.request(Api.register, first);
    store.db.prepare('UPDATE users SET admin=1').run();
    const sha = digest('fixture');
    writeFileSync(join(store.files, sha), 'fixture');
    store.db
      .prepare(
        'INSERT INTO releases(version,platform,size,sha,zh,en,created) VALUES(?,?,?,?,?,?,?)',
      )
      .run('1.0', 'win', 7, sha, '测试', 'Test', Date.now());
    expect((await a.state()).releases).toHaveLength(1);
    const download = await a.request('/api/download/1');
    expect(download.headers.get('content-disposition')).toContain('attachment');
    expect(await download.text()).toBe('fixture');
    await a.request(Api.visibility, { id: 1, visible: false });
    expect((await a.request('/api/download/1')).status).toBe(404);
    expect((await a.state()).releases).toHaveLength(0);
  });
  test('charges one credit for model output and refunds upstream failures', async () => {
    let ok = true;
    const model = createServer((_req, res) => {
      if (!ok) {
        res.writeHead(503);
        res.end();
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { content: 'sample' } }] }));
    });
    const name = 'fixture';
    const bridge = createSite(store, {
      model: { endpoint: await listen(model), name, key: 'fixture-key' },
    });
    try {
      const a = client(await listen(bridge));
      await a.request(Api.register, first);
      const result = await a.request(Api.run, { text: 'hi' });
      expect(await result.json()).toEqual({ output: 'sample' });
      ok = false;
      expect((await a.request(Api.run, { text: 'retry' })).status).toBe(502);
      const state = await a.state();
      expect(state.user?.credits).toBe(welcomeCredits - 1);
      expect(state.user?.ledger[0].reason).toBe('refund');
      expect(JSON.stringify(state)).not.toContain('fixture-key');
    } finally {
      bridge.close();
      model.close();
    }
  });
});
