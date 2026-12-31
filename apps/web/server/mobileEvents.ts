import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';

import { type WebSocket,WebSocketServer } from 'ws';

// Like RemoteRealtime, sockets invalidate cached data. Only authenticated HTTP
// requests may read a snapshot, approve a device or submit a command.
export function mobileEvents(now = Date.now) {
  const sockets = new Map<string, WebSocket>();
  const tickets = new Map<string, { device: string; expires: number; host: string; valid: () => boolean }>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  function revoke(device: string) {
    for (const [k,v] of tickets) if (v.device === device) tickets.delete(k);
    sockets.get(device)?.terminate();
    sockets.delete(device);
  }
  function ticket(device: string, origin: string, prefix: string, valid: () => boolean) {
    for (const [k,v] of tickets) if (v.device === device || v.expires <= now()) tickets.delete(k);
    const key = randomBytes(32).toString('base64url');
    const site = new URL(origin);
    const expires = now() + 20000;
    tickets.set(key, { device, host: site.host, expires, valid });
    const url = new URL(prefix + '/api/remote/v1/ws', site);
    url.protocol = site.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('ticket', key);
    return { protocolVersion: 1, projectionVersion: 4, expiresAt: new Date(expires).toISOString(), wsUrl: url.href };
  }
  function attach(server: Server, prefix = '') {
    server.on('upgrade', (req, stream, head) => {
      const deny = () => stream.destroy();
      const start = prefix + '/api/remote/v1/ws?ticket=';
      if (!req.url?.startsWith(start) || req.headers.origin || req.method !== 'GET') return deny();
      const key = req.url.slice(start.length);
      const grant = tickets.get(key);
      if (!grant || grant.host !== req.headers.host || grant.expires <= now() || !grant.valid()) return deny();
      tickets.delete(key);
      const device = grant.device;
      wss.handleUpgrade(req, stream, head, socket => {
        sockets.get(device)?.terminate();
        let subscribed = false;
        const heartbeat = setInterval(() => {
          if (!subscribed || !grant.valid()) socket.terminate();
          else socket.ping();
        }, 30000);
        heartbeat.unref();
        socket.on('close', () => {
          clearInterval(heartbeat);
          if (sockets.get(device) === socket) sockets.delete(device);
        });
        socket.on('error', () => socket.terminate());
        socket.on('message', (data, binary) => {
          try {
            if (binary || !grant.valid()) return socket.terminate();
            const msg = JSON.parse(data.toString());
            if (msg.type === 'subscribe' && msg.catalog === true && !subscribed && typeof msg.requestId === 'string') {
              sockets.set(device, socket);
              subscribed = true;
              socket.send(JSON.stringify({ type: 'subscribed', catalog: true, requestId: msg.requestId }));
            } else if (msg.type === 'ping') socket.send(JSON.stringify({ type: 'pong', id: msg.id }));
            else socket.terminate();
          } catch { socket.terminate(); }
        });
        socket.send(JSON.stringify({ type: 'hello', protocolVersion: 1, projectionVersion: 4, heartbeatIntervalSeconds: 20 }));
      });
    });
    server.on('close', () => { for (const ws of wss.clients) ws.terminate(); });
    return server;
  }
  function signal(device: string | undefined, type: string) {
    if (!device) return;
    const socket = sockets.get(device);
    if (socket?.readyState === 1 && socket.bufferedAmount < 32768) socket.send(JSON.stringify({ type }));
  }
  return { attach, ticket, revoke, signal };
}
