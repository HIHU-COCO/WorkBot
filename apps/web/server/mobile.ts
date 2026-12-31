import { createHash, randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';

type Owner = (token: string) => Promise<number | null>;
type Command = { id: string; task: string; prompt: string };
interface Link {
  owner: number; pairing: string; desktop: string; phone?: string; code: string; check?: string;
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
  'manifest.webmanifest': 'application/manifest+json', 'WorkBot.apk': 'application/vnd.android.package-archive',
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenPattern = /^[\w-]{43}$/;
const text = (s: unknown, max: number) => typeof s === 'string' && s.length <= max ? s.trim() : '';
const id = (s: unknown) => typeof s === 'string' && idPattern.test(s) ? s : '';
const fresh = () => randomBytes(32).toString('base64url');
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
export function createMobile(ownerFor: Owner, now = Date.now) {
  const links = new Map<string, Link>();
  const budgets = new Map<number, { time: number; joins: number; requests: number }>();
  const prune = () => {
    const time = now();
    for (const [key, link] of links) {
      if (link.expires <= time || time - link.seen > offlineMs) links.delete(key);
    }
    for (const [key, bucket] of budgets) if (bucket.time <= time) budgets.delete(key);
  };
  const timer = setInterval(prune, 15000);
  timer.unref();

  return async function mobile(req: IncomingMessage, res: ServerResponse, path: string, origin: string) {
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
    const host = path === '/api/mobile/desktop';
    if (!host && path !== '/api/mobile/phone') return fail(404);
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json'
        || req.headers.authorization || req.headers['content-encoding']) return fail(400);
    if (host ? (req.headers.origin || (req.headers.cookie && req.headers.cookie !== 'wb_session='))
      : req.headers.origin !== origin || req.headers['x-workbot'] !== '1' || req.headers['x-workbot-session']) return fail(403);
    const key = host ? req.headers['x-workbot-session'] : req.headers.cookie?.match(/(?:^|;\s*)wb_session=([\w-]{43})(?:;|$)/)?.[1];
    if (typeof key !== 'string' || !tokenPattern.test(key)) return fail(401);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > (host ? 32000 : 12000)) return fail(413);
      parts.push(part);
    }
    let body: Record<string, unknown>;
    try { body = JSON.parse(Buffer.concat(parts).toString()); } catch { return fail(400); }
    if (!body || typeof body.action !== 'string') return fail(400);
    const owner = await ownerFor(key);
    if (!owner || owner <= 0 || !Number.isSafeInteger(owner)) return fail(401);
    const token = hash(key);
    prune();
    const time = now();
    const quota = budgets.get(owner) ?? { time: time + 60000, joins: 0, requests: 0 };
    budgets.set(owner, quota);
    if (++quota.requests > 180) return fail(429);
    const act = body.action;
    if (host && act === 'open') {
      for (const [k, v] of links) if (v.desktop === token) links.delete(k);
      if (links.size >= 500 || [...links.values()].filter(v => v.owner === owner).length >= 4) return fail(429);
      const ticket = fresh();
      const code = String(randomInt(10000000, 100000000));
      links.set(ticket, { owner, pairing: fresh(), desktop: token, code, expires: time + pairingMs, seen: time, approved: false, tasks: [], used: new Set() });
      return reply(200, { ticket, code, ttl: pairingMs });
    }
    if (!host && act === 'join') {
      if (++quota.joins > 6) return fail(429);
      const code = text(body.code, 8);
      const link = [...links.values()].find(v => v.owner === owner && v.code === code && !v.phone && !v.approved);
      if (!link || link.desktop === token) return fail(404);
      for (const [k, v] of links) if (v.phone === token) links.delete(k);
      link.phone = token;
      link.check = String(randomInt(1000, 10000));
      return reply(200, { pairing: link.pairing, check: link.check });
    }
    if (host) {
      const ticket = text(body.ticket, 43);
      const link = links.get(ticket);
      if (!link || link.owner !== owner || link.desktop !== token) return fail(410);
      if (act === 'close') { links.delete(ticket); return reply(200, { closed: true }); }
      if (act === 'approve') {
        if (!link.phone || !link.check || body.check !== link.check) return fail(409);
        if (!link.approved) link.expires = time + connectedMs;
        link.approved = true;
      } else if (act !== 'sync') return fail(400);
      if (link.approved && body.tasks !== undefined) {
        const tasks = snapshot(body.tasks);
        if (!tasks) return fail(400);
        link.tasks = tasks;
      }
      if (link.approved && link.pending && body.ack === link.pending.id) {
        link.receipt = { id: link.pending.id, task: id(body.task) };
        link.pending = undefined;
      }
      link.seen = time;
      return reply(200, { approved: link.approved, check: link.check, pending: link.pending, ttl: link.expires - time });
    }
    const pair = [...links].find(([, v]) => v.owner === owner && v.phone === token);
    if (!pair) return fail(410);
    const [ticket, link] = pair;
    if ((body.pairing || act !== 'status') && body.pairing !== link.pairing) return fail(410);
    if (act === 'leave') { links.delete(ticket); return reply(200, { closed: true }); }
    if (act === 'send') {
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
      return reply(200, { accepted: true });
    }
    if (act !== 'status') return fail(400);
    if (!link.approved) return reply(200, { pairing: link.pairing, check: link.check });
    return reply(200, { pairing: link.pairing, approved: true, tasks: link.tasks, pending: link.pending?.id, receipt: link.receipt, online: time - link.seen <= 12000 });
  };
}
