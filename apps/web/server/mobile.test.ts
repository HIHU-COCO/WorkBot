import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

import { afterEach, beforeEach, expect, test } from 'vitest';
import WebSocket from 'ws';

import { createMobile } from './mobile.ts';

const token = () => randomBytes(32).toString('base64url');
let base = '', now = 20000;
const handler = createMobile(async key => key === stranger.session ? 2 : key === desk.session || key === phone.session ? 1 : null, () => now);
const server = handler.attach(createServer((req, res) => { void handler(req, res, req.url!, base); }));
beforeEach(async () => {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address && typeof address !== 'string') base = 'http://127.0.0.1:' + address.port;
});
afterEach(async () => {
  now += 9 * 3600000;
  await new Promise<void>(done => server.close(() => done()));
});
function client(host: boolean) {
  const session = token();
  const deviceKey = token();
  const installationId = randomUUID();
  let credential = '';
  const call = (route: string, body?: object, origin = base) => fetch(base + '/api/remote/v1/' + route, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json',
      ...(host ? { 'X-WorkBot-Session': session } : { Origin: origin, Cookie: 'wb_session=' + session, 'X-WorkBot': '1' }),
      ...(credential ? { 'X-Remote-Device-Credential': credential } : {}),
    }, body: body && JSON.stringify(body),
  });
  async function register() {
    const res = await call('devices/register', { name: host ? 'office' : 'android', installationId,
      deviceKey, kind: host ? 'desktop' : 'mobile', protocolVersion: 1 });
    expect(res.ok).toBe(true);
    const { deviceId } = await res.json();
    credential = deviceId + '.' + deviceKey;
    return deviceId;
  }
  return { session, call, register };
}
const desk = client(true), phone = client(false), stranger = client(false);
const access = () => ({ requestId: randomUUID(), permissions: ['sessions:read','sessions:control'] });
test('desktop registration, account discovery, access grant, idempotent commands and revocation', async () => {
  const id = await desk.register();
  await phone.register();
  await stranger.register();
  expect((await (await phone.call('capabilities')).json()).capabilities).toContain('same_account_access');
  expect((await (await stranger.call('devices')).json()).items).toEqual([]);
  expect((await (await phone.call('devices')).json()).items[0].name).toEqual('office');
  const route = 'devices/' + id + '/access-requests';
  expect((await stranger.call(route, access())).status).toBe(404);
  expect((await phone.call(route, access(), 'https://example.invalid')).status).toBe(403);
  const request = access();
  const { check, requestId: pairing } = await (await phone.call(route, request)).json();
  expect(check).toMatch(/^\d{4}$/);
  expect((await (await desk.call('desktop/sync', {})).json()).requestId).toEqual(pairing);
  const command = { pairing, prompt: 'hello', id: randomUUID(), task: '' };
  expect((await phone.call('commands', command)).status).toBe(403);
  const decision = 'access-requests/' + pairing + '/decision';
  expect((await desk.call(decision, { decision: 'approve', check: '0000' })).status).toBe(409);
  expect((await desk.call(decision, { decision: 'approve', check })).status).toBe(200);
  expect((await phone.call('commands', { ...command, pairing: randomUUID() })).status).toBe(410);
  expect((await phone.call('commands', command)).status).toBe(200);
  expect((await (await desk.call('desktop/sync', {})).json()).pending.id).toBe(command.id);
  const task = randomUUID();
  const tasks = [{ id: task, status: 'completed', title: 'Task', messages: [{ role: 'assistant', text: 'ok' }] }];
  await desk.call('desktop/sync', { ack: command.id, task, tasks });
  await phone.call('commands', command);
  const result = await (await phone.call('sessions/status', { pairing })).json();
  expect(result.tasks).toEqual(tasks);
  expect(result.pending).toBeUndefined();
  expect(result.receipt).toEqual({ id: command.id, task });
  expect((await phone.call('commands', { pairing, id: randomUUID(), task, prompt: 'more' })).status).toBe(200);
  await desk.call('grants/revoke', {});
  expect((await phone.call('sessions/status', { pairing })).status).toBe(410);
});
test('one-use WebSocket ticket, native subscribe handshake and HTTP reconciliation signal', async () => {
  await phone.register();
  const { wsUrl } = await (await phone.call('connection-tickets', { protocolVersion: 1 })).json();
  const socket = new WebSocket(wsUrl);
  const read = async () => JSON.parse(String((await once(socket,'message'))[0]));
  try {
    expect((await read()).type).toBe('hello');
    socket.send(JSON.stringify({type:'subscribe',catalog:true,requestId:'catalog'}));
    expect((await read()).type).toBe('subscribed');
    const event = read();
    await desk.register();
    expect(await event).toEqual({ type:'device.changed' });
    const repeated = new WebSocket(wsUrl);
    expect(await once(repeated, 'error')).toBeTruthy();
    now += 26000;
    expect((await (await phone.call('devices')).json()).items).toEqual([]);
  } finally { socket.terminate(); }
});
test('QR landing page can launch or download Android but contains no login or task form', async () => {
  const res = await fetch(base + '/mobile/');
  expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  const html = await res.text();
  expect(html).toContain('WorkBot.apk');
  expect(html).not.toContain('<form');
  expect((await fetch(base + '/mobile/other')).status).toBe(404);
});
