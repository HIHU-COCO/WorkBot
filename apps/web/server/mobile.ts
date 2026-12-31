import { createHash, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { mobileEvents } from './mobileEvents.ts';

type Owner = (token: string) => Promise<number | null>;
type Command = { id: string; task: string; prompt: string };
interface Link {
  owner: number; pairing?: string; desktop: string; phone?: string; check?: string;
  expires: number; seen: number; approved: boolean; tasks: Task[];
  pending?: Command; receipt?: { id: string; task: string }; used: Set<string>;
}
type Task = {
  id: string; title: string; status: string;
  messages: { role: 'assistant' | 'user'; text: string }[];
};
const assets: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8', 'mobile.js': 'text/javascript; charset=utf-8',
  'mobile.css': 'text/css; charset=utf-8', 'icon.png': 'image/png',
  'WorkBot.apk': 'application/vnd.android.package-archive',
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenPattern = /^[\w-]{43}$/;
const text = (s: unknown, max: number) => typeof s === 'string' && s.length <= max ? s.trim() : '';
const id = (s: unknown) => typeof s === 'string' && idPattern.test(s) ? s : '';
type Device = { owner: number; host: boolean; token: string; name: string; fingerprint: string; secret: string; seen: number };
const pairingMs = 120_000;
const connectedMs = 8 * 60 * 60_000;
const offlineMs = 25_000;

function snapshot(input: unknown): Task[] | null {
  if (!Array.isArray(input) || input.length > 12) return null;
  const tasks: Task[] = [];
  for (const t of input) {
    if (!t || !id(t.id) || !['running', 'idle', 'completed', 'error'].includes(t.status)
        || !Array.isArray(t.messages) || t.messages.length > 24) return null;
    const task: Task = { id: t.id, title: text(t.title, 80), status: t.status, messages: [] };
    for (const m of t.messages) {
      if (!m || !['user', 'assistant'].includes(m.role) || !text(m.text, 8000)) return null;
      task.messages.push({ role: m.role, text: m.text });
    }
    tasks.push(task);
  }
  return tasks;
}

// Pairing data is short-lived. No account tokens, files or conversation history are written to disk.
export function createMobile(ownerFor: Owner, now = Date.now, prefix = '') {
  const events = mobileEvents(now);
  const devices = new Map<string, Device>();
  const links = new Map<string, Link>();
  const budgets = new Map<number, { time: number; joins: number; requests: number }>();
  function broadcast(owner: number) {
    for (const [id, device] of devices) if (!device.host && device.owner === owner) events.signal(id, 'device.changed');
  }
  function remove(key: string) {
    const device = devices.get(key);
    if (!device) return;
    devices.delete(key);
    events.revoke(key);
    if (device.host) {
      const link = links.get(key);
      links.delete(key);
      events.signal(link?.phone, 'access.changed');
      broadcast(device.owner);
    } else {
      for (const [k, v] of links) if (v.phone === key) remove(k);
    }
  }
  const prune = () => {
    const time = now();
    for (const [key, link] of links) {
      if (link.expires <= time || time - link.seen > offlineMs) remove(key);
    }
    for (const [key, device] of devices) if (!device.host && time - device.seen > 120000) remove(key);
    for (const [key, bucket] of budgets) if (bucket.time <= time) budgets.delete(key);
  };
  const timer = setInterval(prune, 15000);
  timer.unref();

  async function mobile(req: IncomingMessage, res: ServerResponse, path: string, origin: string) {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const fail = (status: number) => reply(status, { ok: false });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (path.startsWith('/mobile/')) {
      if (!['GET', 'HEAD'].includes(req.method || '')) return fail(405);
      const name = path.slice(8) || 'index.html';
      if (!Object.hasOwn(assets, name)) return fail(404);
      const file = await readFile(new URL('../mobile/' + name, import.meta.url)).catch(() => null);
      if (!file) return fail(404);
      res.setHeader('Content-Type', assets[name]);
      res.setHeader('Content-Length', file.byteLength);
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      if (name === 'WorkBot.apk') res.setHeader('Content-Disposition', 'attachment; filename="WorkBot.apk"');
      res.end(req.method === 'HEAD' ? undefined : file);
      return;
    }
    const host = !!req.headers['x-workbot-session'];
    const api = '/api/remote/v1';
    if (!path.startsWith(api + '/')) return fail(404);
    const route = path.slice(api.length);
    const get = route === '/devices' || route === '/capabilities';
    if (req.method !== (get ? 'GET' : 'POST') || (!get && req.headers['content-type']?.split(';')[0] !== 'application/json')
        || req.headers.authorization || req.headers['content-encoding']) return fail(400);
    if (host ? (req.headers.origin || (req.headers.cookie && req.headers.cookie !== 'wb_session='))
      : req.headers.origin !== origin || req.headers['x-workbot'] !== '1') return fail(403);
    const key = host ? req.headers['x-workbot-session'] : req.headers.cookie?.match(/(?:^|;\s*)wb_session=([\w-]{43})(?:;|$)/)?.[1];
    if (typeof key !== 'string' || !tokenPattern.test(key)) return fail(401);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > (host ? 32000 : 12000)) return fail(413);
      parts.push(part);
    }
    let body: Record<string, unknown>;
    try { body = get ? {} : JSON.parse(Buffer.concat(parts).toString()); } catch { return fail(400); }
    if (!body || typeof body !== 'object') return fail(400);
    const owner = await ownerFor(key);
    if (!owner || owner <= 0 || !Number.isSafeInteger(owner)) return fail(401);
    const token = hash(key);
    prune();
    const time = now();
    const quota = budgets.get(owner) ?? { time: time + 60000, joins: 0, requests: 0 };
    budgets.set(owner, quota);
    if (++quota.requests > 240) return fail(429);
    const capabilities = ['same_account_access', 'session.create', 'session.continue'];
    if (route === '/capabilities') return reply(200, { enabled: true, protocolVersions: [1], projectionVersions: [4], capabilities });
    if (route === '/devices/register') {
      const name = text(body.name, 80);
      const installation = id(body.installationId);
      const secret = text(body.deviceKey, 43);
      if (!installation || !name || !tokenPattern.test(secret) || body.protocolVersion !== 1 ||
          body.kind !== (host ? 'desktop' : 'mobile')) return fail(400);
      const fingerprint = hash(owner + ':' + body.kind + ':' + installation + ':' + secret);
      for (const [k,v] of devices) if (v.token === token || v.fingerprint === fingerprint) remove(k);
      if (devices.size >= 1000 || [...devices.values()].filter(v => v.owner === owner).length >= 8) return fail(429);
      const deviceId = randomUUID();
      devices.set(deviceId, { owner, host, token, name, fingerprint, secret: hash(secret), seen: time });
      if (host) {
        links.set(deviceId, { owner, desktop: token, expires: time + connectedMs, seen: time, approved: false, tasks: [], used: new Set() });
        broadcast(owner);
      }
      return reply(200, { deviceId, userId: String(owner), scopeKey: 'workbot', ttl: connectedMs });
    }
    const credential = text(req.headers['x-remote-device-credential'], 90);
    const [deviceId, secret] = credential.split('.');
    const device = devices.get(deviceId);
    if (!device || !secret || device.owner !== owner || device.token !== token ||
        device.host !== host || device.secret !== hash(secret)) return fail(410);
    device.seen = time;
    if (route === '/connection-tickets') {
      if (body.protocolVersion !== 1) return fail(400);
      return reply(200, events.ticket(deviceId, origin, prefix, () => devices.get(deviceId) === device));
    }
    if (route === '/devices' && !host) {
      const items = [...links].filter(([,v]) => v.owner === owner && (!v.phone || v.phone === deviceId))
        .map(([key, v]) => ({ deviceId: key, name: devices.get(key)!.name, connectionStatus: 'online',
          remoteEnabled: true, protocolVersion: 1, capabilities,
          ...(v.approved ? { grant: { status: 'active', permissions: ['sessions:read','sessions:control'] } } : {}) }));
      return reply(200, { items });
    }
    const target = /^\/devices\/([a-f0-9-]{36})\/access-requests$/.exec(route)?.[1];
    if (!host && target) {
      if (++quota.joins > 6) return fail(429);
      const link = links.get(target);
      const requestId = id(body.requestId);
      if (!requestId || !Array.isArray(body.permissions) || !body.permissions.includes('sessions:read') ||
          !body.permissions.includes('sessions:control')) return fail(400);
      if (!link || link.owner !== owner || (link.phone && link.phone !== deviceId)) return fail(404);
      if (link.phone && link.pairing !== requestId || [...links.values()].some(v => v.phone === deviceId && v !== link)) return fail(409);
      if (!link.phone) {
        link.phone = deviceId;
        link.pairing = requestId;
        link.check = String(randomInt(1000, 10000));
        link.expires = time + pairingMs;
        events.signal(target, 'access.changed');
      }
      return reply(200, { requestId, status: link.approved ? 'approved' : 'pending', check: link.check });
    }
    if (host) {
      const link = links.get(deviceId);
      if (!link || link.desktop !== token) return fail(410);
      if (route === '/grants/revoke') { remove(deviceId); return reply(200, { closed: true }); }
      const approve = route === '/access-requests/' + link.pairing + '/decision';
      if (approve) {
        if (body.decision !== 'approve' || !link.phone || !link.check || body.check !== link.check) return fail(409);
        if (!link.approved) link.expires = time + connectedMs;
        link.approved = true;
        events.signal(link.phone, 'access.changed');
      } else if (route !== '/desktop/sync') return fail(400);
      if (link.approved && body.tasks !== undefined) {
        const tasks = snapshot(body.tasks);
        if (!tasks) return fail(400);
        link.tasks = tasks;
        events.signal(link.phone, 'catalog.changed');
      }
      if (link.approved && link.pending && body.ack === link.pending.id) {
        link.receipt = { id: link.pending.id, task: id(body.task) };
        link.pending = undefined;
        events.signal(link.phone, 'command.changed');
      }
      link.seen = time;
      return reply(200, { approved: link.approved, check: link.check, requestId: link.pairing,
        mobileName: link.phone && devices.get(link.phone)?.name, pending: link.pending, ttl: link.expires - time });
    }
    const pair = [...links].find(([, v]) => v.owner === owner && v.phone === deviceId);
    if (!pair || body.pairing !== pair[1].pairing) return fail(410);
    const [desktop, link] = pair;
    if (route === '/grants/revoke') { remove(desktop); return reply(200, { closed: true }); }
    if (route === '/commands') {
      if (!link.approved) return fail(403);
      const task = body.task === '' ? '' : id(body.task);
      const prompt = text(body.prompt, 2400);
      const turn = id(body.id);
      if (!turn || !prompt || task !== body.task || prompt.includes(String.fromCharCode(0))) return fail(400);
      if (link.used.has(turn)) return reply(200, { accepted: true });
      if (link.pending || time - link.seen > 12000 || (task && !link.tasks.some(v => v.id === task && v.status !== 'running'))) return fail(409);
      if (link.used.size >= 300 || (!task && link.tasks.length >= 12)) return fail(429);
      link.pending = { id: turn, task, prompt };
      link.used.add(turn);
      events.signal(desktop, 'command.changed');
      return reply(200, { accepted: true });
    }
    if (route !== '/sessions/status') return fail(400);
    if (!link.approved) return reply(200, { pairing: link.pairing, check: link.check });
    return reply(200, { pairing: link.pairing, approved: true, tasks: link.tasks, pending: link.pending?.id, receipt: link.receipt, online: time - link.seen <= 12000 });
  }
  return Object.assign(mobile, { attach: events.attach });
}
