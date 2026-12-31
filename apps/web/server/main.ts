import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

import { Api } from '../contract.ts';
import { actions, type Model } from './actions.ts';
import { createMediaHandler, mediaPath } from './media.ts';
import { createMobile } from './mobile.ts';
import { createSharedDeepseekHandler } from './sharedDeepseek.ts';
import { loadSharedDeepseekConfig, sharedChatPath, type SharedDeepseekConfig } from './sharedDeepseekConfig.ts';
import { dataDir, RequestError, Store } from './store.ts';

const post = 'POST';
const local = '127.0.0.1';
async function readBody(req: IncomingMessage) {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) throw new RequestError('invalid', 413);
    buffers.push(chunk);
  }
  try {
    const obj = JSON.parse(Buffer.concat(buffers).toString());
    if (obj && typeof obj === 'object' && !Array.isArray(obj))
      return obj as Record<string, unknown>;
  } catch {
    /* malformed input */
  }
  throw new RequestError('invalid');
}
function send(res: ServerResponse, data: unknown) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}
export function createSite(store: Store, options: {
  origin?: string;
  model?: Model;
  sharedDeepseek?: SharedDeepseekConfig;
  mediaToken?: string;
} = {}) {
  const action = actions(store, options.model);
  const mobile = createMobile(async token => {
    const id = store.owner(token);
    return id && !store.account(id).admin ? id : null;
  });
  const media = createMediaHandler(store, options.mediaToken);
  const shared = options.sharedDeepseek;
  const chat = shared && createSharedDeepseekHandler(shared.model, fetch, {
    allowHttpUpstream: shared.allowHttpUpstream,
    store,
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const port = req.socket.localPort;
    const origins = options.origin
      ? [options.origin]
      : ['http://127.0.0.1:' + port, 'http://localhost:' + port];
    if (!origins.some(origin => new URL(origin).host === req.headers.host))
      throw new RequestError('origin', 403);
    const path = new URL(req.url || '/', origins[0]).pathname;
    if (path.startsWith('/mobile/') || path.startsWith('/api/remote/v1/')) {
      if (req.url !== path) throw new RequestError('missing', 404);
      const origin = origins.find(value => new URL(value).host === req.headers.host)!;
      return mobile(req, res, path, origin);
    }
    if (path === mediaPath || path.startsWith(mediaPath + '/')) return media(req, res);
    const head = req.method === 'HEAD';
    if (req.method !== post && req.method !== 'GET' && !head)
      throw new RequestError('invalid', 405);
    if (!path.startsWith('/api/')) {
      if (req.method === post) throw new RequestError('invalid', 405);
      const asset = /^\/assets\/[\w.-]+\.(js|css|svg|woff2)$/.test(path);
      const file = asset || path === '/mark.svg' ? path.slice(1) : 'index.html';
      const types: Record<string, string> = {
        css: 'text/css',
        js: 'text/javascript',
        html: 'text/html',
        svg: 'image/svg+xml',
        woff2: 'font/woff2',
      };
      const full = join('dist', file);
      const info = statSync(full, { throwIfNoEntry: false });
      if (!info?.isFile()) throw new RequestError('missing', 404);
      res.setHeader('Content-Type', types[file.split('.').pop()!] + '; charset=utf-8');
      res.setHeader('Content-Length', info.size);
      if (asset) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (head) return res.end();
      return pipeline(createReadStream(full), res);
    }
    // The desktop relay requires an explicit credential. Browser cookies never
    // authorize a model call, and the browser POST checks below remain unchanged.
    if (path === sharedChatPath) {
      if (!chat || req.url !== sharedChatPath) throw new RequestError('missing', 404);
      if (req.method !== post) throw new RequestError('invalid', 405);
      return chat(req, res);
    }
    const key = req.headers.cookie?.match(/(?:^|;\s*)wb_session=([\w-]+)/)?.[1] || '';
    if (req.method === post) {
      if (
        !origins.includes(req.headers.origin || '') ||
        req.headers['x-workbot'] !== '1' ||
        req.headers['content-type']?.split(';')[0] !== 'application/json'
      )
        throw new RequestError('origin', 403);
      const cookie = (value: string) =>
        res.setHeader(
          'Set-Cookie',
          'wb_session=' +
            value +
            '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
            (value ? 604800 : 0) +
            (options.origin ? '; Secure' : ''),
        );
      return send(
        res,
        await action(path, await readBody(req), key, req.socket.remoteAddress || local, cookie),
      );
    }
    const user = store.owner(key);
    if (path === Api.state)
      return send(res, {
        user: user ? store.account(user) : null,
        ...(user && chat ? { sharedDeepseek: true } : {}),
        model: options.model?.name || '',
        releases: store.releases(),
      });
    if (path === Api.releases) return send(res, store.releases());
    if (path === Api.console) {
      if (!user || !store.account(user).admin) throw new RequestError('forbidden', 403);
      return send(res, store.admin());
    }
    const download = /^\/api\/download\/(\d+)$/.exec(path);
    const release = download && store.releases().find(row => row.id === Number(download[1]));
    if (!release) throw new RequestError('missing', 404);
    const filename =
      'WorkBot-' +
      release.version +
      '-' +
      release.platform +
      (release.platform === 'win' ? '.exe' : '.dmg');
    res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', release.size);
    if (head) return res.end();
    return pipeline(createReadStream(join(store.files, release.sha)), res);
  }
  return mobile.attach(createServer({ requestTimeout: 30000, headersTimeout: 15000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    );
    handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return res.destroy();
      const known = error instanceof RequestError;
      if (!known) console.error('[WorkBotWeb]', error);
      res.statusCode = known ? error.status : 500;
      send(res, { error: known ? error.message : 'service' });
    });
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4310);
  const origin = process.env.WORKBOT_ORIGIN;
  const { WORKBOT_MODEL_URL: endpoint, WORKBOT_MODEL_KEY: key, WORKBOT_MODEL: name } = process.env;
  if (endpoint && !endpoint.startsWith('https://') && new URL(endpoint).hostname !== local)
    throw Error('Use HTTPS for remote models');
  if (origin && (new URL(origin).origin !== origin || !origin.startsWith('https://')))
    throw Error('Use a canonical HTTPS origin');
  if (process.argv.includes('--dev')) {
    const { build } = await import('vite');
    await build({ build: { watch: { exclude: ['**/.local/**'] } } });
  }
  const sharedDeepseek = loadSharedDeepseekConfig(process.env);
  if (sharedDeepseek?.model.endpoint.startsWith('http:')) {
    console.warn('[WorkBotWeb] The shared model upstream uses HTTP. The model key and prompts travel unencrypted.');
  }
  const server = createSite(new Store(dataDir), {
    origin,
    sharedDeepseek,
    mediaToken: process.env.WORKBOT_MEDIA_TOKEN,
    model: endpoint && key && name ? { endpoint, key, name } : undefined,
  });
  server.listen(port, local, () =>
    console.log('[WorkBotWeb] ' + (origin || 'http://' + local + ':' + port)),
  );
}
