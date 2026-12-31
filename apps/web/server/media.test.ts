import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createSite } from './main.ts';
import { createMediaHandler } from './media.ts';
import { digest, Store } from './store.ts';

const jobs = '/api/workbot/media/jobs';
const worker = 'http://127.0.0.1:14321' + jobs;
const token = 'abc123ef'.repeat(8);
const firstOwner = digest('workbot:media:v1:1:1');
const secondOwner = digest('workbot:media:v1:2:1');
const id = '6c60c65b-9493-44a4-a9c6-3b06b688e01b';
const input = { kind: 'image', ratio: 'square', prompt: '湖边日出', requestId: '049d3d85-17d0-4df0-a4da-129b4581a972' };
const job = { id, kind: input.kind, ratio: input.ratio, prompt: input.prompt, status: 'running', createdAt: 1789000000000, progress: 50 };
const list = { images: true, videos: true, jobs: [job] };
const auth = (session: string) => ({ 'X-WorkBot-Session': session });
const file = '/' + id + '/file';
const cancel = '/' + id + '/cancel';
let dir: string, store: Store, server: Server, base: string, first: string, second: string;
const remote = vi.fn<typeof fetch>();

async function listen(mediaToken?: string) {
  vi.stubGlobal('fetch', remote);
  server = createSite(store, { mediaToken });
  vi.unstubAllGlobals();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing test port');
  base = 'http://127.0.0.1:' + address.port + jobs;
}

beforeEach(async () => {
  remote.mockReset();
  dir = mkdtempSync(join(tmpdir(), 'workbot-media-test-'));
  store = new Store(dir);
  store.db.exec("INSERT INTO users(id,name,email,password,created) VALUES (1,'a','a@test.invalid','unused',1),(2,'b','b@test.invalid','unused',1)");
  first = store.session(1, '');
  second = store.session(2, '');
  await listen(token);
});

afterEach(() => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
});

function send(path = '', body?: object, session = first) {
  return fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...auth(session), 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

test('only forwards a pseudonymous owner and the independent local service credential', async () => {
  const privateFields = { filename: 'private.png', workflow: 'internal', debug: 'private' };
  remote.mockResolvedValueOnce(Response.json({ job: { ...job, ...privateFields }, ...privateFields }))
    .mockResolvedValueOnce(Response.json({ ...list, jobs: [{ ...job, ...privateFields }], ...privateFields }))
    .mockResolvedValueOnce(Response.json({ job: { ...job, status: 'cancelled' } }));
  expect(await (await send('', input)).json()).toEqual({ job });
  expect(await (await send()).json()).toEqual(list);
  expect(await (await send(cancel, {})).json()).toEqual({ job: { ...job, status: 'cancelled' } });
  expect(remote.mock.calls.map(([url]) => url)).toEqual([worker, worker, worker + cancel]);
  for (const [, init] of remote.mock.calls) {
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      authorization: 'Bearer ' + token, 'x-workbot-owner': firstOwner,
      ...(init?.method === 'POST' ? { 'content-type': 'application/json' } : {}),
    });
    expect(JSON.stringify(init)).not.toContain(first);
  }
  expect(JSON.parse(String(remote.mock.calls[0][1]?.body))).toEqual(input);
  expect(remote.mock.calls[2][1]?.body).toBe('{}');
});

test('keeps the owner stable across logins but isolates new accounts reusing a deleted SQLite ID', async () => {
  remote.mockImplementation(async () => Response.json(list));
  await send('', undefined, second);
  await send('', undefined, store.session(2, ''));
  store.db.exec("DELETE FROM sessions WHERE owner=2; DELETE FROM users WHERE id=2;" +
    "INSERT INTO users(name,email,password,created) VALUES ('new','new@test.invalid','unused',2)");
  const next = store.db.prepare('SELECT id FROM users WHERE name=?').get('new');
  expect(next?.id).toBe(2);
  await send('', undefined, store.session(2, ''));
  const owners = remote.mock.calls.map(([, init]) => new Headers(init?.headers).get('x-workbot-owner'));
  expect(owners).toEqual([secondOwner, secondOwner, expect.stringMatching(/^[a-f0-9]{64}$/)]);
  expect(owners[2]).not.toBe(secondOwner);
  expect(JSON.stringify(remote.mock.calls)).not.toContain('@test.invalid');
});

test('rejects browser credentials, forged users, mixed, duplicate and expired sessions', async () => {
  const invalid: Record<string, string>[] = [
    {}, { Cookie: 'wb_session=' + first }, { Authorization: 'Bearer ' + first },
    { ...auth(first), Authorization: 'Bearer other' }, { ...auth(first), Cookie: 'wb_session=' + second },
    { ...auth(first), 'X-WorkBot-Owner': '2' }, auth(first + ', ' + second), auth('invalid'), auth('a'.repeat(43)),
  ];
  for (const headers of invalid) expect((await fetch(base, { headers })).status).toBe(401);
  store.db.exec('UPDATE sessions SET expires=0');
  const expired = await send();
  expect(expired.status).toBe(401);
  expect(await expired.json()).toEqual({ error: 'auth' });
  expect(remote).not.toHaveBeenCalled();
});

test('uses the current account on every job lookup and withholds results after logout', async () => {
  remote.mockImplementation(async (_, init) => {
    if (new Headers(init?.headers).get('x-workbot-owner') === secondOwner)
      return new Response('private worker info', { status: 404 });
    store.db.exec('DELETE FROM sessions WHERE owner=1');
    return Response.json(list);
  });
  for (const result of [await send(file, undefined, second), await send(cancel, {}, second)]) {
    expect(result.status).toBe(404);
    expect(await result.json()).toEqual({ error: 'missing' });
  }
  expect((await send()).status).toBe(401);
  expect((await send()).status).toBe(401);
  expect(remote).toHaveBeenCalledTimes(3);
});

test('strictly allowlists operations and rejects workflow, owner, invalid media and excess data', async () => {
  for (const body of [
    { ...input, owner: 2 }, { ...input, workflow: {} }, { ...input, kind: 'video' },
    { ...input, requestId: 'not-a-uuid' }, { ...input, prompt: '   ' }, { ...input, prompt: 'x'.repeat(1201) },
  ]) expect((await send('', body)).status).toBe(400);
  expect((await send(cancel, { owner: 1 })).status).toBe(400);
  expect((await send(cancel, { data: 'x'.repeat(20000) })).status).toBe(400);
  for (const path of ['?owner=2', '/invalid/file', file + '/extra', cancel, '/' + id + '/workflow']) {
    expect((await send(path)).status).toBe(404);
  }
  expect((await send(file, {})).status).toBe(404);
  expect(remote).not.toHaveBeenCalled();
});

test('forwards only trimmed video narration and never includes it in returned job history', async () => {
  const line = '🌊'.repeat(80);
  const video = { ...input, kind: 'video', ratio: 'portrait' };
  const videoJob = { ...job, kind: video.kind, ratio: video.ratio };
  remote.mockResolvedValueOnce(Response.json({ job: { ...videoJob, narration: line } }))
    .mockResolvedValueOnce(Response.json({ job: videoJob }));
  expect(await (await send('', { ...video, narration: '  ' + line + '  ' })).json()).toEqual({ job: videoJob });
  expect(JSON.parse(String(remote.mock.calls[0][1]?.body))).toEqual({ ...video, narration: line });
  expect((await send('', video)).status).toBe(200);
  expect(JSON.parse(String(remote.mock.calls[1][1]?.body))).toEqual(video);
});

test.each([
  [null, {}, false, '', '  '],
  ['a\nb', 'a\t', 'a\u0085b', '\udfff', '🌊'.repeat(81)],
])('rejects invalid video narration before invoking the renderer', async (...invalid) => {
  for (const narration of invalid) {
    expect((await send('', { ...input, kind: 'video', ratio: 'landscape', narration })).status).toBe(400);
  }
  expect(remote).not.toHaveBeenCalled();
});

test('rejects speech on images and extra fields alongside a valid spoken line', async () => {
  expect((await send('', { ...input, narration: 'Read this' })).status).toBe(400);
  expect((await send('', { ...input, kind: 'video', ratio: 'landscape', narration: 'Read this', workflow: {} })).status).toBe(400);
  expect(remote).not.toHaveBeenCalled();
});

test('rate limits submissions across sessions for one user while polling and other owners still work', async () => {
  remote.mockImplementation(async (_, init) => Response.json(init?.body ? { job } : list));
  const another = store.session(1, '');
  for (let i = 0; i < 6; i++) expect((await send('', input)).ok).toBe(true);
  const limited = await send('', input, another);
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ error: 'rate' });
  expect((await send()).ok).toBe(true);
  expect((await send('', { ...input, kind: 'video', ratio: 'portrait' }, second)).ok).toBe(true);
});

test('accepts bounded PNG and MP4 payloads without copying service headers', async () => {
  for (const [type, hex] of [['image/png', '89504e470d0a1a0a'], ['video/mp4', '0000000c6674797069736f6d']]) {
    const bytes = Buffer.from(hex, 'hex');
    remote.mockResolvedValueOnce(new Response(bytes, { headers: {
      'Content-Type': type, 'Set-Cookie': 'private', 'Content-Disposition': 'attachment; filename="private"',
    } }));
    const result = await send(file);
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe(type);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(result.headers.has('content-disposition')).toBe(false);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
  }
  for (const response of [
    new Response('html', { headers: { 'Content-Type': 'text/html' } }),
    new Response('invalid signature', { headers: { 'Content-Type': 'image/png' } }),
    new Response('too large', { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(24 * 1024 * 1024 + 1) } }),
  ]) {
    remote.mockResolvedValueOnce(response);
    expect((await send(file)).status).toBe(503);
  }
});

test('rejects unexpected job data and reports only fixed public errors', async () => {
  for (const response of [
    Response.json({ ...list, jobs: [{ ...job, status: 'internal error' }] }),
    Response.json({ ...list, jobs: [{ ...job, progress: 101 }] }),
    Response.json({ ...list, jobs: [{ ...job, prompt: token }] }),
    Response.json({ ...list, jobs: [{ ...job, prompt: first }] }),
    Response.json({ ...list, jobs: Array(13).fill(job) }),
    new Response('internal redirect', { status: 302, headers: { Location: 'https://untrusted.invalid' } }),
    new Response('internal access denied', { status: 401 }),
  ]) {
    remote.mockResolvedValueOnce(response);
    const result = await send();
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: 'unavailable' });
  }
  remote.mockRejectedValueOnce(new Error(token));
  expect(await (await send()).json()).toEqual({ error: 'unavailable' });
  remote.mockResolvedValueOnce(Response.json({ job: { ...job, id: input.requestId } }));
  expect((await send(cancel, {})).status).toBe(503);
  for (const [status, error] of [[400, 'invalid'], [409, 'busy'], [429, 'rate']] as const) {
    remote.mockResolvedValueOnce(new Response('private error', { status }));
    const result = await send();
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error });
  }
});

test('requires an explicit service token and never prints a malformed value', async () => {
  expect(() => createMediaHandler(store, 'invalid-sensitive-value')).toThrow(/^Invalid WORKBOT_MEDIA_TOKEN$/);
  server.close();
  await listen();
  expect((await send()).status).toBe(503);
  expect(remote).not.toHaveBeenCalled();
});
