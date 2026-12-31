import type { IncomingMessage, ServerResponse } from 'node:http';

import { desktopCredential, limiter } from './security.ts';
import { digest, RequestError, type Store } from './store.ts';

export const mediaPath = '/api/workbot/media';
const jobsPath = mediaPath + '/jobs';
const worker = 'http://127.0.0.1:14321';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const json = 'application/json';
const png = 'image/png';
const mp4 = 'video/mp4';
const maxFile = 24 * 1024 * 1024;
const states = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
const Operation = { List: 'list', Create: 'create', Cancel: 'cancel', File: 'file' } as const;
const invalid = () => new RequestError('invalid', 400);
const unauthorized = () => new RequestError('auth', 401);
const unavailable = () => new RequestError('unavailable', 503);

// Never pass the incoming request URL to fetch. Keep the authority and path
// structure fixed, even if another route is added to the web server later.
function workerEndpoint(target: ReturnType<typeof route>): string {
  const endpoint = new URL(jobsPath, worker);
  if (target.op === Operation.Cancel || target.op === Operation.File) {
    if (!target.id || !uuid.test(target.id)) throw invalid();
    const action = target.op === Operation.Cancel ? 'cancel' : 'file';
    endpoint.pathname = jobsPath + '/' + encodeURIComponent(target.id) + '/' + action;
  }
  return endpoint.href;
}

function route(req: IncomingMessage) {
  if (req.url === jobsPath) {
    if (req.method === 'GET') return { op: Operation.List };
    if (req.method === 'POST') return { op: Operation.Create };
  }
  if (req.url?.startsWith(jobsPath + '/')) {
    const [id, action, extra] = req.url.slice(jobsPath.length + 1).split('/');
    if (uuid.test(id) && extra === undefined) {
      if (req.method === 'GET' && action === Operation.File) return { op: Operation.File, id };
      if (req.method === 'POST' && action === Operation.Cancel) return { op: Operation.Cancel, id };
    }
  }
  throw new RequestError('missing', 404);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validInput({ kind, ratio, prompt }: Record<string, unknown>) {
  return (kind === 'image' || kind === 'video')
    && (ratio === 'landscape' || ratio === 'portrait' || (kind === 'image' && ratio === 'square'))
    && typeof prompt === 'string' && !!prompt.trim() && [...prompt].length <= 1200
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(prompt);
}

async function readBytes(stream: AsyncIterable<Uint8Array>, max: number, fail: () => RequestError) {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > max) throw fail();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

async function* responseChunks(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parse(bytes: Buffer, fail: () => RequestError): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw fail();
  }
}

async function requestBody(req: IncomingMessage, cancel: boolean) {
  if (req.headersDistinct['content-type']?.length !== 1 || req.headers['content-encoding']
    || req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== json) throw invalid();
  const body = parse(await readBytes(req.iterator({ destroyOnReturn: false }), 16 * 1024, invalid), invalid);
  if (!record(body)) throw invalid();
  if (cancel && !Object.keys(body).length) return '{}';
  if (cancel || Object.keys(body).length !== (Object.hasOwn(body, 'narration') ? 5 : 4) || !validInput(body)
    || typeof body.requestId !== 'string' || !uuid.test(body.requestId)) throw invalid();
  const { kind, ratio, prompt, requestId, narration } = body;
  if (narration === undefined) return JSON.stringify({ kind, ratio, prompt, requestId });
  if (kind !== 'video' || typeof narration !== 'string' || /[\p{Cc}\p{Cs}]/u.test(narration)
    || !narration.trim() || [...narration.trim()].length > 80) throw invalid();
  return JSON.stringify({ kind, ratio, prompt, requestId, narration: narration.trim() });
}

// Copy only the public job contract. No worker diagnostics, paths or workflow
// metadata may escape through either the list or the single-job responses.
function job(value: unknown) {
  if (!record(value) || !validInput(value)) throw unavailable();
  const { id, kind, ratio, prompt, status, createdAt, progress } = value;
  if (typeof id !== 'string' || !uuid.test(id) || typeof status !== 'string' || !states.has(status)
    || typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt <= 0
    || (progress !== undefined && (typeof progress !== 'number' || !Number.isInteger(progress)
      || progress < 0 || progress > 100))) throw unavailable();
  return { id, kind, ratio, prompt, status, createdAt, progress };
}

function result(value: unknown, target: ReturnType<typeof route>) {
  if (!record(value)) throw unavailable();
  if (target.op === Operation.List) {
    const { images, videos, jobs } = value;
    if (typeof images !== 'boolean' || typeof videos !== 'boolean'
      || !Array.isArray(jobs) || jobs.length > 12) throw unavailable();
    return { images, videos, jobs: jobs.map(job) };
  }
  const item = job(value.job);
  if (target.id && target.id !== item.id) throw unavailable();
  return { job: item };
}

async function output(response: Response, target: ReturnType<typeof route>, secrets: string[]) {
  if (response.status === 400) throw invalid();
  if (response.status === 404) throw new RequestError('missing', 404);
  if (response.status === 409) throw new RequestError('busy', 409);
  if (response.status === 429) throw new RequestError('rate', 429);
  if (!response.ok || !response.body || response.headers.has('content-encoding')) throw unavailable();
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const file = target.op === Operation.File;
  const max = file ? maxFile : 256 * 1024;
  const length = response.headers.get('content-length');
  if ((file ? type !== png && type !== mp4 : type !== json) || Number(length) > max) throw unavailable();
  const bytes = await readBytes(responseChunks(response.body), max, unavailable);
  if (length !== null && bytes.length !== Number(length)) throw unavailable();
  if (secrets.some(secret => bytes.includes(secret))) throw unavailable();
  if (type === png && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { type, bytes };
  if (type === mp4 && bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') return { type, bytes };
  if (file) throw unavailable();
  const data = JSON.stringify(result(parse(bytes, unavailable), target));
  if (secrets.some(secret => data.includes(secret))) throw unavailable();
  return { type: json, bytes: Buffer.from(data) };
}

export function createMediaHandler(store: Store, token?: string, fetcher = fetch) {
  if (token && !/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid WORKBOT_MEDIA_TOKEN');
  // SQLite may reuse the highest deleted user ID. Bind jobs to the original
  // registration as well, without sending email addresses or database IDs.
  const registration = store.db.prepare('SELECT created FROM users WHERE id=?');
  function ownerFor(session: string) {
    const id = store.owner(session);
    const created = id && registration.get(id)?.created;
    if (!id || typeof created !== 'number' || !Number.isSafeInteger(created)) throw unauthorized();
    return digest('workbot:media:v1:' + id + ':' + created);
  }
  const limit = limiter('rate');
  let inFlight = 0;
  let downloads = 0;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const target = route(req);
    const session = desktopCredential(req)?.session;
    if (!session || req.headers.cookie !== undefined || req.headers['x-workbot-owner'] !== undefined)
      throw unauthorized();
    const owner = ownerFor(session);
    if (!token) throw unavailable();
    const file = target.op === Operation.File;
    limit('media:' + owner, 120);
    if (target.op === Operation.Create) limit('create:' + owner, 6);
    if (file) limit('file:' + owner, 24);
    if (inFlight >= 32 || (file && downloads >= 4)) throw new RequestError('rate', 429);
    inFlight++;
    if (file) downloads++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
      const body = req.method === 'POST' ? await requestBody(req, target.op === Operation.Cancel) : undefined;
      if (ownerFor(session) !== owner) throw unauthorized();
      const response = await fetcher(workerEndpoint(target), {
        method: req.method, body, redirect: 'error', credentials: 'omit',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        headers: {
          Authorization: 'Bearer ' + token, 'X-WorkBot-Owner': owner,
          ...(body ? { 'Content-Type': json } : {}),
        },
      });
      const data = await output(response, target, [token, session]);
      if (ownerFor(session) !== owner) throw unauthorized();
      res.setHeader('Content-Type', data.type);
      res.setHeader('Content-Length', data.bytes.length);
      res.end(data.bytes);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw unavailable();
    } finally {
      res.off('close', cancel);
      cancel();
      inFlight--;
      if (file) downloads--;
    }
  };
}
