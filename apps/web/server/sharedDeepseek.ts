import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Model } from './actions.ts';
import { limiter } from './security.ts';
import { digest, RequestError, type Store } from './store.ts';

const profileUrl = 'https://lobsterai-server.youdao.com/api/user/profile';
const deepseek = 'deepseek-v4.1-flash';
const alias = 'workbot-shared-' + deepseek;
const maxBytes = 4 * 1024 * 1024;
const maxTokens = 8192;
const invalid = 'invalid';
const json = 'application/json';
const sse = 'text/event-stream';
const ended = '[DONE]';
const fields = new Set([
  'model', 'messages', 'stream', 'stream_options', 'tools', 'tool_choice', 'parallel_tool_calls',
  'max_tokens', 'max_completion_tokens', 'n', 'temperature', 'top_p', 'stop', 'response_format',
  'frequency_penalty', 'presence_penalty', 'seed', 'reasoning_effort', 'thinking', 'store',
  'prompt_cache_key', 'user', 'logprobs', 'top_logprobs',
]);

function record(input: unknown): input is Record<string, unknown> {
  return Boolean(input && typeof input === 'object' && !Array.isArray(input));
}

async function readChat(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== json || req.headers['content-encoding'])
    throw new RequestError(invalid, 415);
  if (Number(req.headers['content-length']) > maxBytes) throw new RequestError(invalid, 413);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new RequestError(invalid, 413);
    parts.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new RequestError(invalid);
  }
  if (!record(body) || Object.keys(body).some(key => !fields.has(key))
    || (body.model !== alias && body.model !== deepseek)
    || !Array.isArray(body.messages) || !body.messages.length || !body.messages.every(record)
    || (body.n !== undefined && body.n !== 1)
    || (body.stream !== undefined && typeof body.stream !== 'boolean')
    || (body.tools !== undefined && (!Array.isArray(body.tools)
      || !body.tools.every(tool => record(tool) && tool.type === 'function' && record(tool.function))))
    || (body.max_tokens !== undefined && body.max_completion_tokens !== undefined))
    throw new RequestError(invalid);
  const tokens = body.max_tokens ?? body.max_completion_tokens ?? maxTokens;
  if (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens < 1)
    throw new RequestError(invalid);
  delete body.max_completion_tokens;
  delete body.user;
  delete body.store;
  return { ...body, stream: body.stream, max_tokens: Math.min(tokens, maxTokens) };
}

async function* chunks(response: Response, limit: number) {
  if (!response.body) throw new RequestError('service', 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      limit -= value.length;
      if (limit < 0) throw new RequestError('service', 502);
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readText(response: Response, limit: number) {
  let data = '';
  for await (const chunk of chunks(response, limit)) data += chunk;
  return data;
}

// The two issuers must never see each other's credentials or share rate-limit keys.
function workBotOwner(store: Pick<Store, 'owner'> | undefined, session: string) {
  const id = store?.owner(session);
  if (!id) throw new RequestError('unauthorized', 401);
  return 'workbot:' + id;
}

async function authenticate(fetcher: typeof fetch, authorization: string, signal: AbortSignal) {
  const response = await fetcher(profileUrl, {
    method: 'GET', headers: { Authorization: authorization }, redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (response.status === 401 || response.status === 403) throw new RequestError('unauthorized', 401);
  if (!response.ok) throw new RequestError('service', 502);
  const result: unknown = JSON.parse(await readText(response, 256 * 1024));
  if (record(result) && result.code === 0 && record(result.data)) {
    for (const id of [result.data.userId, result.data.id, result.data.yid]) {
      if ((typeof id === 'string' && id.trim()) || (typeof id === 'number' && Number.isSafeInteger(id)))
        return digest(String(id).trim());
    }
  }
  throw new RequestError('unauthorized', 401);
}

function completion(raw: string, key: string) {
  const value: unknown = JSON.parse(raw);
  if (!record(value) || 'error' in value || !Array.isArray(value.choices))
    throw new RequestError('service', 502);
  const output = JSON.stringify(value);
  if (output.includes(JSON.stringify(key).slice(1, -1))) throw new RequestError('service', 502);
  return output;
}

async function reply(response: Response, res: ServerResponse, stream: boolean, key: string, signal: AbortSignal) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || type !== (stream ? sse : json)) throw new RequestError('service', 502);
  if (!stream) {
    const data = completion(await readText(response, maxBytes), key);
    res.setHeader('Content-Type', json);
    res.end(data);
    return;
  }
  // Validate complete SSE events, including errors inside an HTTP 200 response.
  res.setHeader('X-Accel-Buffering', 'no');
  let buffer = '';
  for await (const chunk of chunks(response, 16 * maxBytes)) {
    const frames = (buffer + chunk).split(/\r?\n\r?\n/);
    buffer = frames.pop()!;
    if (buffer.length > maxBytes) throw new RequestError('service', 502);
    for (const frame of frames) {
      if (/^event:\s*error/m.test(frame)) throw new RequestError('service', 502);
      const data = frame.split(/\r?\n/).filter(s => s.startsWith('data:')).map(s => s.slice(5).trim()).join('\n');
      if (!data) continue;
      const done = data === ended;
      const output = done ? data : completion(data, key);
      if (!res.headersSent) res.setHeader('Content-Type', sse + '; charset=utf-8');
      if (done) {
        res.end('data: ' + ended + '\n\n');
        return;
      }
      if (!res.write('data: ' + output + '\n\n')) await once(res, 'drain', { signal });
    }
  }
  throw new RequestError('service', 502);
}

export function createSharedDeepseekHandler(
  model: Model,
  fetcher: typeof fetch = fetch,
  { allowHttpUpstream = false, store }: { allowHttpUpstream?: boolean; store?: Pick<Store, 'owner'> } = {},
) {
  const { name, endpoint, key } = model;
  const url = URL.parse(endpoint);
  if (!url || (url.protocol !== 'https:' && !(allowHttpUpstream && url.protocol === 'http:'))
    || url.username || url.password || /[?#]/.test(url.href) || !url.pathname.endsWith('/chat/completions')
    || name !== deepseek || !/^[!-~]+$/.test(key)) throw new Error('Invalid shared DeepSeek configuration');
  const limit = limiter();
  const active = new Map<string, number>();
  let inFlight = 0;
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Node can silently discard duplicate Authorization headers in req.headers.
    const { authorization = [], 'x-workbot-session': sessions = [] } = req.headersDistinct;
    if (authorization.length + sessions.length !== 1 ||
      (sessions.length ? !/^[\w-]{43}$/.test(sessions[0]) : !/^Bearer [\w.~+/-]+=*$/i.test(authorization[0])))
      throw new RequestError('unauthorized', 401);
    if (inFlight >= 32) throw new RequestError('busy', 429);
    limit('global', 300);
    inFlight++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
      const body = await readChat(req);
      const owner = sessions.length
        ? workBotOwner(store, sessions[0])
        : await authenticate(fetcher, authorization[0], controller.signal);
      limit(owner, 30);
      const count = active.get(owner) || 0;
      if (count >= 2) throw new RequestError('busy', 429);
      active.set(owner, count + 1);
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
        const response = await fetcher(endpoint, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': json, Authorization: 'Bearer ' + key },
          body: JSON.stringify({ ...body, model: name }),
        });
        await reply(response, res, body.stream === true, key, signal);
      } finally {
        const left = active.get(owner)! - 1;
        if (left) active.set(owner, left);
        else active.delete(owner);
      }
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError('service', error instanceof Error && error.name === 'TimeoutError' ? 504 : 502);
    } finally {
      inFlight--;
      res.off('close', cancel);
      cancel();
    }
  };
}
