import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { createMobile } from './mobile.ts';

const token = () => randomBytes(32).toString('base64url');
const desktop = token(), phone = token(), stranger = token(), peer = token();
let base = '', now = 20000;
const handler = createMobile(async key => [phone, desktop, peer].includes(key) ? 1 : key === stranger ? 2 : null, () => now);
const server = createServer((req, res) => { void handler(req, res, req.url!, base); });
beforeEach(async () => {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address && typeof address !== 'string') base = 'http://127.0.0.1:' + address.port;
});
afterEach(async () => {
  now += 100000;
  await new Promise<void>(done => server.close(() => done()));
});
function request(host: boolean, key: string, action: string, body = {}, origin = base) {
  return fetch(base + '/api/mobile/' + (host ? 'desktop' : 'phone'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
      ...(host ? { 'X-WorkBot-Session': key } : { Origin: origin, Cookie: 'wb_session=' + key, 'X-WorkBot': '1' }) },
    body: JSON.stringify({ action, ...body }),
  });
}
test('separates browser, desktop and other accounts and requires a physical confirmation', async () => {
  expect((await request(true, token(), 'open')).status).toBe(401);
  const { ticket, code } = await (await request(true, desktop, 'open')).json();
  expect((await request(false, stranger, 'join', { code })).status).toBe(404);
  expect((await request(false, phone, 'join', { code }, 'https://other.invalid')).status).toBe(403);
  const { check, pairing } = await (await request(false, phone, 'join', { code })).json();
  expect(check).toMatch(/^\d{4}$/);
  expect((await request(false, peer, 'join', { code })).status).toBe(404);
  expect((await request(false, phone, 'send', { pairing, prompt: 'test' })).status).toBe(403);
  expect((await request(true, stranger, 'sync', { ticket })).status).toBe(410);
  expect((await request(true, desktop, 'approve', { ticket, check: 'wrong' })).status).toBe(409);
  expect((await request(true, desktop, 'approve', { ticket, check })).status).toBe(200);
  expect((await request(true, desktop, 'approve', { ticket, check })).status).toBe(200);
  expect((await request(false, phone, 'send', { pairing: token() })).status).toBe(410);
  const command = { pairing, prompt: 'hello', id: randomUUID(), task: '' };
  expect((await request(false, phone, 'send', { ...command, task: randomUUID() })).status).toBe(409);
  expect((await request(false, phone, 'send', command)).status).toBe(200);
  expect((await request(false, phone, 'send', { ...command, id: randomUUID() })).status).toBe(409);
  expect((await (await request(true, desktop, 'sync', { ticket })).json()).pending).toEqual({ id: command.id, prompt: command.prompt, task: '' });
  const task = randomUUID();
  const tasks = [{ id: task, status: 'completed', title: 'Task', messages: [{ role: 'assistant', text: 'ok' }] }];
  await request(true, desktop, 'sync', { ticket, ack: command.id, task, tasks });
  await request(false, phone, 'send', command);
  const result = await (await request(false, phone, 'status')).json();
  expect(result.tasks).toEqual(tasks);
  expect(result.pending).toBeUndefined();
  expect(result.receipt).toEqual({ id: command.id, task });
  expect((await request(false, phone, 'send', { pairing, id: randomUUID(), task, prompt: 'follow-up' })).status).toBe(200);
  await request(true, desktop, 'close', { ticket });
  expect((await request(false, phone, 'status')).status).toBe(410);
});
test('expires pairing even on a healthy connection and drops a desktop after heartbeats stop', async () => {
  const { ticket, code } = await (await request(true, desktop, 'open')).json();
  for (let i = 0; i < 5; i++) {
    now += 20000;
    expect((await request(true, desktop, 'sync', { ticket })).status).toBe(200);
  }
  now += 20001;
  expect((await request(false, phone, 'join', { code })).status).toBe(404);
  const next = await (await request(true, desktop, 'open')).json();
  await request(false, phone, 'join', { code: next.code });
  now += 26000;
  expect((await request(false, phone, 'status')).status).toBe(410);
});
test('serves mobile assets without exposing arbitrary paths or allowing frames', async () => {
  const res = await fetch(base + '/mobile/');
  expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(await res.text()).toContain('WorkBot');
  expect((await fetch(base + '/mobile/other')).status).toBe(404);
});
