import { createHash } from 'node:crypto';

import {
  WorkBotAuthError as Failure,
  type WorkBotProfile,
  type WorkBotSignIn,
} from '../../shared/auth/workbotAccount';
import { sharedDeepseekEndpointForOrigin } from '../../shared/providers/sharedDeepseek';
import type { WorkBotMediaIpc } from '../../shared/workbotMedia/constants';
import { mediaRequest } from './workbotMedia';

const PROVIDER = 'workbot-portal';
const requestTimeout = 12_000;
const sevenDays = 7 * 24 * 60 * 60 * 1000;

declare const __WORKBOT_PUBLIC_ACCOUNT_ORIGIN__: string | null;

// An official install always uses the issuer selected at build time. Do not let
// stale launcher settings redirect email credentials to another account server.
export function getWorkBotAccountOrigin(packaged: boolean): string | null {
  if (packaged && typeof __WORKBOT_PUBLIC_ACCOUNT_ORIGIN__ === 'string') {
    return resolveWorkBotOrigin(__WORKBOT_PUBLIC_ACCOUNT_ORIGIN__);
  }
  return resolveWorkBotOrigin(process.env.WORKBOT_ACCOUNT_ORIGIN
    ?? (packaged ? undefined : 'http://127.0.0.1:4310'));
}

export interface WorkBotGrant {
  provider: typeof PROVIDER;
  origin: string;
  sealed: string;
  expires: number;
}

export interface AccountCipher {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
  getSelectedStorageBackend?(): string;
}

export function isWorkBotGrant(value: unknown): value is WorkBotGrant {
  return !!value && typeof value === 'object' && 'provider' in value && value.provider === PROVIDER;
}

// Only the main process selects the destination. Never derive it from a renderer,
// a downloaded link, the static marketing site or the model gateway.
export function resolveWorkBotOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value);
    if (/(?:^|\.)youdao\.com$/.test(url.hostname)) return null;
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port;
    if ((!local && url.protocol !== 'https:') || url.username || url.password
      || (url.pathname !== '/' && (local || !/^\/workbot\/?$/.test(url.pathname)
        || ![url.origin + '/workbot', url.origin + '/workbot/'].includes(value)))
      || url.search || url.hash || url.hostname.endsWith('.github.io')) return null;
    return url.origin + (url.pathname === '/' ? '' : '/workbot');
  } catch {
    return null;
  }
}

function validate(input: WorkBotSignIn) {
  if (!input || typeof input.email !== 'string' || input.email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())
    || typeof input.password !== 'string' || input.password.length < 10 || input.password.length > 128
    || typeof input.register !== 'boolean'
    || (input.register && (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 36))) {
    throw new Error(Failure.Invalid);
  }
}

export function workBotError(e: unknown): Failure {
  return Object.values(Failure).find(code => e instanceof Error && e.message === code) ?? Failure.Unavailable;
}

export class WorkBotAccount {
  // Only an authenticated /api/state response from this issuer can enable the relay.
  private sharedGrant: string | null = null;

  constructor(
    readonly origin: string,
    private readonly cipher: AccountCipher,
    private readonly request: typeof fetch = globalThis.fetch,
  ) {
    if (!origin || resolveWorkBotOrigin(origin) !== origin) throw new Error(Failure.Invalid);
  }

  private async send(path: string, signal: AbortSignal, session?: string, data?: object) {
    const response = await this.request(this.origin + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        ...(session ? { Cookie: 'wb_session=' + session } : {}),
        ...(data ? { Origin: new URL(this.origin).origin, 'X-WorkBot': '1', 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
    });
    if (response.status === 401) throw new Error(session ? Failure.Session : Failure.Credentials);
    if (response.status === 409) throw new Error(Failure.Duplicate);
    if (response.status === 429) throw new Error(Failure.Busy);
    if (response.status === 400) throw new Error(Failure.Invalid);
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      throw new Error(Failure.Unavailable);
    }
    return response;
  }

  private async verify(session: string, signal: AbortSignal) {
    const res = await this.send('/api/state', signal, session);
    const { user, sharedDeepseek } = await res.json() as {
      user?: { id: number; name: string } | null;
      sharedDeepseek?: boolean;
    };
    if (user === null) throw new Error(Failure.Session);
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || typeof user.name !== 'string' || !user.name.trim()) {
      throw new Error(Failure.Unavailable);
    }
    // Scope IDs to the issuer. Never reuse numeric IDs from the legacy provider.
    const id = 'workbot-' + createHash('sha256').update(this.origin).digest('hex').slice(0, 20) + '-' + user.id;
    const profile: WorkBotProfile = { userId: id, yid: id, nickname: user.name, avatarUrl: null, accountMode: 'personal' };
    return { profile, shared: sharedDeepseek === true };
  }

  async signIn(input: WorkBotSignIn, signal: AbortSignal) {
    validate(input);
    if (!this.cipher.isEncryptionAvailable() || this.cipher.getSelectedStorageBackend?.() === 'basic_text') {
      throw new Error(Failure.Unavailable);
    }
    const res = await this.send(input.register ? '/api/register' : '/api/login', signal, undefined, {
      email: input.email.trim(), password: input.password,
      ...(input.register ? { name: input.name!.trim() } : {}),
    });
    const session = res.headers.get('set-cookie')?.match(/^wb_session=([\w-]{43});/i)?.[1];
    if (!session || !(await res.json() as { ok?: boolean }).ok) throw new Error(Failure.Unavailable);
    try {
      const { profile: user, shared } = await this.verify(session, signal);
      signal.throwIfAborted();
      const expires = Date.now() + sevenDays;
      const sealed = this.cipher.encryptString(JSON.stringify({ session, origin: this.origin, expires })).toString('base64');
      const grant: WorkBotGrant = { provider: PROVIDER, origin: this.origin, sealed, expires };
      this.sharedGrant = shared ? sealed : null;
      return { grant, user };
    } catch (err) {
      void this.revoke(session);
      throw err;
    }
  }

  private open(grant: WorkBotGrant): string {
    try {
      if (grant.origin === this.origin && grant.expires > Date.now() && this.cipher.isEncryptionAvailable()
        && this.cipher.getSelectedStorageBackend?.() !== 'basic_text') {
        const data = JSON.parse(this.cipher.decryptString(Buffer.from(grant.sealed, 'base64')));
        if (data.origin === this.origin && data.expires === grant.expires
          && typeof data.session === 'string' && /^[\w-]{43}$/.test(data.session)) return data.session;
      }
    } catch {
      // The OS may no longer be able to decrypt a session from an older installation.
    }
    throw new Error(Failure.Session);
  }

  async requestPhone(grant: WorkBotGrant, body: object, signal: AbortSignal) {
    const { action, ticket, requestId, ...data } = body as Record<string, unknown>;
    const route = action === 'open' ? '/devices/register' : action === 'ticket' ? '/connection-tickets'
      : action === 'close' ? '/grants/revoke' : action === 'approve' ? '/access-requests/' + encodeURIComponent(String(requestId)) + '/decision'
      : action === 'capabilities' ? '/capabilities' : '/desktop/sync';
    const get = action === 'capabilities';
    return this.request(this.origin + '/api/remote/v1' + route, {
      method: get ? 'GET' : 'POST', signal, redirect: 'error', credentials: 'omit', body: get ? undefined : JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', 'X-WorkBot-Session': this.open(grant),
        ...(typeof ticket === 'string' ? { 'X-Remote-Device-Credential': ticket } : {}) },
    });
  }

  async requestVoice(grant: WorkBotGrant, kind: 'asr' | 'tts', body: string | Uint8Array<ArrayBuffer>, signal: AbortSignal) {
    signal.throwIfAborted();
    const path = kind === 'asr' ? '/api/workbot/voice/asr' : '/api/workbot/voice/tts';
    return this.request(this.origin + path, {
      method: 'POST', signal, redirect: 'error', credentials: 'omit', body,
      headers: {
        'X-WorkBot-Session': this.open(grant),
        'Content-Type': kind === 'asr' ? 'application/octet-stream' : 'application/json',
      },
    });
  }

  async restore(grant: WorkBotGrant): Promise<WorkBotProfile> {
    const { profile, shared } = await this.verify(this.open(grant), AbortSignal.timeout(requestTimeout));
    this.sharedGrant = shared ? grant.sealed : null;
    return profile;
  }

  sharedEndpoint(grant: WorkBotGrant): string | null {
    return grant.origin === this.origin && grant.expires > Date.now() && grant.sealed === this.sharedGrant
      ? sharedDeepseekEndpointForOrigin(this.origin) : null;
  }

  // The session is never a model key, an upstream Bearer token, or visible to the renderer.
  async requestShared(grant: WorkBotGrant, endpoint: string, body: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (endpoint !== this.sharedEndpoint(grant)) throw new Error(Failure.Unavailable);
    return this.request(endpoint, {
      method: 'POST', redirect: 'error', credentials: 'omit', body, signal,
      headers: { 'Content-Type': 'application/json', 'X-WorkBot-Session': this.open(grant) },
    });
  }

  async requestMedia(grant: WorkBotGrant, channel: WorkBotMediaIpc, input: unknown, signal: AbortSignal) {
    signal.throwIfAborted();
    const { path, body } = mediaRequest(channel, input);
    return this.request(this.origin + path, {
      method: body ? 'POST' : 'GET', body, signal, redirect: 'error', credentials: 'omit',
      headers: {
        'X-WorkBot-Session': this.open(grant),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  }

  private async revoke(session: string) {
    try {
      await this.send('/api/logout', AbortSignal.timeout(4000), session, {});
    } catch {
      // Local credentials must still be discarded while offline.
    }
  }

  async logout(grant: WorkBotGrant) {
    if (this.sharedGrant === grant.sealed) this.sharedGrant = null;
    try { await this.revoke(this.open(grant)); } catch { /* Expired, unreadable, or a different issuer. */ }
  }
}
