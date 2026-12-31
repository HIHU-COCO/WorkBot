import { randomUUID } from 'node:crypto';

import { REMOTE_PROTOCOL_VERSION, RemoteCapability } from '../../shared/remote/constants';
import { PhoneAction, type PhoneView } from '../../shared/workbotPhone/constants';
import type { CoworkSession } from '../coworkStore';

type Task = Pick<CoworkSession, 'status' | 'messages' | 'title'>;
interface Link {
  base: string;
  current(): boolean;
  request(input: object): Promise<Response>;
}
interface Deps {
  identity(): { name: string; installationId: string; deviceKey: string };
  session(): Link | null;
  submit(prompt: string, turn: string, sessionId?: string): Promise<string | undefined>;
  read(id: string): Task | null;
  awake(value: boolean): void;
}
interface Connected extends Link {
  ticket: string;
  requestId?: string;
  socket?: WebSocket;
  retry?: ReturnType<typeof setTimeout>;
  tasks: Map<string, string>;
  results: Map<string, string>;
  lastSuccess: number;
}
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(v);

// Only project conversation text from tasks created through this pairing.
// Tool results, reasoning, file payloads and pre-existing desktop sessions stay local.
export function projectPhoneTasks(tasks: Map<string, string>, read: Deps['read']) {
  let remaining = 22000;
  return Array.from(tasks).reverse().flatMap(([id, raw]) => {
    const session = read(raw);
    if (!session) return [];
    const messages: { role: string; text: string }[] = [];
    let allowance = Math.min(12000, remaining);
    for (const m of session.messages.slice(-64).reverse()) {
      if (allowance < 50 || messages.length === 24) break;
      if (m.type !== 'user' && m.type !== 'assistant') continue;
      if (m.metadata?.isThinking || typeof m.content !== 'string') continue;
      let text = m.content.trim();
      if (!text) continue;
      text = text.slice(0, 8000);
      while (text.length && Buffer.byteLength(JSON.stringify(text)) > allowance) text = text.slice(0, Math.floor(text.length * 0.86));
      if (!text) break;
      const cost = Buffer.byteLength(JSON.stringify(text)) + 48;
      remaining -= cost;
      allowance -= cost;
      messages.unshift({ role: m.type, text });
    }
    return [{ id, title: session.title.slice(0, 64), status: session.status, messages }];
  });
}

export class WorkBotPhone {
  private view: PhoneView = { phase: 'off', awake: false };
  private link?: Connected;
  private opening?: Link;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;
  private confirmation?: string;
  private prev = '';
  private receipt?: { ack: string; task: string };
  private readonly deps: Deps;

  constructor(deps: Deps) { this.deps = deps; }

  close(phase: PhoneView['phase'] = 'off') {
    clearTimeout(this.timer);
    const old = this.link;
    clearTimeout(old?.retry);
    old?.socket?.close();
    this.link = undefined;
    this.opening = undefined;
    this.receipt = undefined;
    this.confirmation = undefined;
    this.prev = '';
    if (this.view.awake) this.deps.awake(false);
    this.view = { phase, awake: false };
    if (old?.current()) void old.request({ action: 'close', ticket: old.ticket }).catch(() => {});
  }

  async control(action: PhoneAction, check?: string): Promise<PhoneView> {
    if (action === PhoneAction.Close) this.close();
    if (this.link && !this.link.current()) this.close('signedOut');
    if (!this.deps.session()) return { phase: 'signedOut', awake: false };
    if (action === PhoneAction.Open && !this.link && !this.opening) {
      const opening = this.deps.session()!;
      this.opening = opening;
      try {
        const discovery = await opening.request({ action: 'capabilities' });
        const caps = discovery.ok ? await discovery.json() : null;
        if (!caps?.enabled || !caps.protocolVersions?.includes(REMOTE_PROTOCOL_VERSION) ||
            !caps.capabilities?.includes(RemoteCapability.SameAccountAccess)) throw new Error('Unsupported remote service');
        if (this.opening !== opening || !opening.current()) return this.view;
        const identity = this.deps.identity();
        const res = await opening.request({ action: 'open', ...identity, kind: 'desktop', protocolVersion: REMOTE_PROTOCOL_VERSION });
        if (!res.ok) throw new Error('mobile unavailable');
        const { deviceId } = await res.json();
        if (!validId(deviceId)) throw new Error('mobile unavailable');
        const ticket = deviceId + '.' + identity.deviceKey;
        if (this.opening !== opening || !opening.current()) {
          if (opening.current()) void opening.request({ action: 'close', ticket }).catch(() => {});
          return this.view;
        }
        this.link = { ...opening, ticket, tasks: new Map(), results: new Map(), lastSuccess: Date.now() };
        this.view = { phase: 'pair', name: identity.name, awake: false, url: opening.base + '/mobile/' };
        void this.connect(this.link);
        void this.poll();
      } catch {
        if (this.opening === opening) this.close('unavailable');
      } finally {
        if (this.opening === opening) this.opening = undefined;
      }
    } else if (action === PhoneAction.Approve && this.view.phase === 'confirm' && check && check === this.view.check) {
      this.confirmation = check;
      if (!this.busy) await this.poll();
    } else if (action === PhoneAction.Awake && this.link) {
      const awake = !this.view.awake;
      this.deps.awake(awake);
      this.view = { ...this.view, awake };
    }
    if (this.view.phase === 'signedOut') this.view = { phase: 'off', awake: false };
    return this.view;
  }

  // Match the desktop RemoteBridge handshake. WS carries invalidations, never task data.
  private async connect(link: Connected) {
    if (link !== this.link || !link.current()) return;
    const retry = () => {
      if (link === this.link) link.retry = setTimeout(() => void this.connect(link), 15000);
    };
    try {
      const res = await link.request({ action: 'ticket', ticket: link.ticket, protocolVersion: REMOTE_PROTOCOL_VERSION, projectionVersion: 4 });
      if (!res.ok) throw new Error('Ticket unavailable');
      const data = await res.json();
      if (link !== this.link || !link.current()) return;
      const url = new URL(data.wsUrl);
      const base = new URL(link.base);
      if (url.protocol !== 'wss:' || url.host !== base.host || url.username || url.password ||
          url.pathname !== base.pathname.replace(/\/$/, '') + '/api/remote/v1/ws' ||
          !/^\?ticket=[\w-]{43}$/.test(url.search) || url.hash || !(Date.parse(data.expiresAt) > Date.now())) return;
      const socket = new WebSocket(url);
      link.socket = socket;
      const requestId = randomUUID();
      socket.onclose = retry;
      socket.onerror = () => socket.close();
      socket.onmessage = evt => {
        if (link !== this.link || !link.current()) return socket.close();
        try {
          const frame = JSON.parse(String(evt.data));
          if (frame.type === 'hello' && frame.protocolVersion === REMOTE_PROTOCOL_VERSION) {
            socket.send(JSON.stringify({ type: 'subscribe', catalog: true, sessions: [], requestId }));
          } else if (['access.changed', 'command.changed', 'subscribed'].includes(frame.type) && !this.busy) {
            void this.poll();
          }
        } catch { socket.close(); }
      };
    } catch { retry(); }
  }

  private async poll() {
    clearTimeout(this.timer);
    const link = this.link;
    if (!link) return;
    if (this.busy) { this.timer = setTimeout(() => void this.poll(), 500); return; }
    if (!link.current()) return this.close('signedOut');
    this.busy = true;
    try {
      const tasks = this.view.phase === 'connected' ? projectPhoneTasks(link.tasks, this.deps.read) : [];
      const snapshot = JSON.stringify(tasks);
      const confirm = this.confirmation;
      const response = await link.request({
        action: confirm ? 'approve' : 'sync', check: confirm, ticket: link.ticket,
        ...(confirm ? { decision: 'approve', requestId: link.requestId } : {}),
        ...this.receipt, ...(this.prev !== snapshot ? { tasks } : {}),
      });
      if (link !== this.link) return;
      if (!link.current() || response.status === 401) return this.close('signedOut');
      if (response.status === 410) return this.close('expired');
      if (!response.ok) throw new Error('sync');
      const data = await response.json();
      if (link !== this.link || !link.current()) return;
      link.lastSuccess = Date.now();
      this.prev = snapshot;
      this.receipt = undefined;
      const expires = Date.now() + Number(data.ttl);
      if (data.approved !== true) {
        if (this.view.phase === 'connected') return this.close('expired');
        if (typeof data.check === 'string' && /^\d{4}$/.test(data.check)) {
          if (!validId(data.requestId)) return this.close('expired');
          link.requestId = data.requestId;
          this.view = { phase: 'confirm', name: data.mobileName, check: data.check, awake: this.view.awake, expires };
        } else this.view = { ...this.view, expires, reconnecting: false };
        return;
      }
      if (this.view.phase !== 'connected' && !confirm) return this.close('expired');
      this.confirmation = undefined;
      this.view = { phase: 'connected', awake: this.view.awake, expires };
      const cmd = data.pending;
      if (!cmd || !validId(cmd.id)) return;
      if (!link.results.has(cmd.id)) {
        const prior = link.tasks.get(cmd.task);
        link.results.set(cmd.id, '');
        const valid = cmd.task === '' ? link.tasks.size < 12 : !!prior && !!this.deps.read(prior);
        if (valid && typeof cmd.prompt === 'string' && cmd.prompt.trim() && cmd.prompt.length <= 2400
            && link.current() && link.results.size <= 300) {
          const result = await this.deps.submit(cmd.prompt, cmd.id, prior).catch((): undefined => undefined);
          if (link !== this.link || !link.current()) return;
          if (result && (!prior || result === prior)) {
            const task = prior ? cmd.task : randomUUID();
            link.tasks.delete(task);
            link.tasks.set(task, result);
            link.results.set(cmd.id, task);
          }
        }
      }
      this.receipt = { ack: cmd.id, task: link.results.get(cmd.id)! };
    } catch {
      if (link !== this.link) return;
      if (Date.now() - link.lastSuccess > 23000) return this.close('expired');
      this.view = { ...this.view, reconnecting: true };
    } finally {
      this.busy = false;
      if (link === this.link) this.timer = setTimeout(() => void this.poll(),
        this.receipt || (this.confirmation && !this.view.reconnecting) ? 150 : this.view.phase === 'connected' && link.tasks.size ? 2300 : link.socket?.readyState === 1 ? 7500 : 2000);
    }
  }
}
