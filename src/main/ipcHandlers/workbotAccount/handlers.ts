import type { IpcMain } from 'electron';

import { AuthIpcChannel, AuthSessionStatus } from '../../../shared/auth/constants';
import { WorkBotAuthError as Failure, type WorkBotProfile, type WorkBotResult, type WorkBotSignIn } from '../../../shared/auth/workbotAccount';
import type { WorkBotMediaIpc } from '../../../shared/workbotMedia/constants';
import type { AuthLoginAttempt } from '../../libs/authLoginAttempt';
import { type WorkBotAccount, workBotError, type WorkBotGrant } from '../../libs/workbotAccount';

interface Deps {
  ipcMain: Pick<IpcMain, 'handle'>;
  client: WorkBotAccount | null;
  mainWindowId: () => number | undefined;
  showLogin: () => boolean;
  attempt: AuthLoginAttempt;
  read: () => WorkBotGrant | null;
  hasOtherAccount: () => boolean;
  save: (grant: WorkBotGrant, user: WorkBotProfile) => void;
  onVerified: (sender?: number) => void;
  onExpired: () => void;
  onRetire?: () => void;
  stopBrowser: () => Promise<void>;
}

// No website cookie or server response body is exposed to a renderer. Only a
// verified account can open the gate, even if a previous launch saved a grant.
export function registerWorkBotAccountHandlers(deps: Deps) {
  const { client, attempt, read } = deps;
  let voiceLifetime: AbortController | undefined;
  let verified: string | null = null;
  let mediaLifetime: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const retire = () => {
    deps.onRetire?.();
    voiceLifetime?.abort();
    voiceLifetime = undefined;
    verified = null;
    mediaLifetime?.abort();
    mediaLifetime = undefined;
    clearTimeout(timer);
  };
  const active = (grant: WorkBotGrant) => !!verified && verified === grant.sealed && grant.expires > Date.now();
  const schedule = (grant: WorkBotGrant) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (read()?.sealed === grant.sealed) void refresh(grant);
    }, Math.max(1000, Math.min(grant.expires - Date.now(), 5 * 60_000)));
    timer.unref();
  };
  const unavailable = (hasCredentials: boolean) => ({
    success: false, status: AuthSessionStatus.TemporarilyUnavailable, hasCredentials,
  });
  async function refresh(grant: WorkBotGrant) {
    try {
      if (!client) throw new Error(Failure.Session);
      const previousEndpoint = client.sharedEndpoint(grant);
      const user = await client.restore(grant);
      if (read()?.sealed !== grant.sealed) return unavailable(false);
      const first = !active(grant);
      verified = grant.sealed;
      schedule(grant);
      if (first || previousEndpoint !== client.sharedEndpoint(grant)) deps.onVerified();
      return { success: true, status: AuthSessionStatus.Authenticated, user, hasCredentials: true, enterpriseContext: null as null };
    } catch (err) {
      if (read()?.sealed !== grant.sealed) return unavailable(false);
      if (workBotError(err) !== Failure.Session && grant.expires > Date.now()) {
        if (active(grant)) schedule(grant);
        return unavailable(active(grant));
      }
      retire();
      deps.onExpired();
      return { success: false, status: AuthSessionStatus.Expired, hasCredentials: false };
    }
  }

  deps.ipcMain.handle(AuthIpcChannel.WorkBotOrigin, () => client?.origin ?? null);
  // Other windows can ask to show the form, but only the main window can submit it.
  deps.ipcMain.handle(AuthIpcChannel.RequestWorkBotLogin, event => {
    if (event.senderFrame !== event.sender.mainFrame || verified || deps.hasOtherAccount()) return false;
    return deps.showLogin();
  });
  deps.ipcMain.handle(AuthIpcChannel.WorkBotSignIn, async (event, input: WorkBotSignIn): Promise<WorkBotResult> => {
    if (!client || event.sender.id !== deps.mainWindowId() || event.senderFrame !== event.sender.mainFrame
      || deps.hasOtherAccount() || verified) return { success: false, error: Failure.Unavailable };
    const generation = attempt.begin();
    try {
      await deps.stopBrowser();
      if (!attempt.isCurrent(generation)) return { success: false, error: Failure.Cancelled };
      return await attempt.runExchange<WorkBotResult>(async ({ signal, isCurrent }) => {
        const { grant, user } = await client.signIn(input, signal);
        if (!isCurrent() || deps.hasOtherAccount() || verified) {
          void client.logout(grant);
          return { success: false, error: Failure.Cancelled };
        }
        try {
          deps.save(grant, user);
        } catch {
          void client.logout(grant);
          return { success: false, error: Failure.Unavailable };
        }
        verified = grant.sealed;
        schedule(grant);
        deps.onVerified(event.sender.id);
        return { success: true, user };
      });
    } catch (err) {
      return { success: false, error: attempt.isCurrent(generation) ? workBotError(err) : Failure.Cancelled };
    }
  });
  return {
    active, refresh, retire, configured: client !== null,
    phoneSession() {
      const grant = read();
      if (!client || !grant || !active(grant)) return null;
      const current = () => active(grant) && read()?.sealed === grant.sealed;
      return {
        base: client.origin, current,
        async request(body: object) {
          if (!current()) throw new Error(Failure.Session);
          return client.requestPhone(grant, body, AbortSignal.timeout(10000));
        },
      };
    },
    mediaSession() {
      const grant = read();
      if (!client || !grant || !active(grant)) return null;
      const { signal } = mediaLifetime ??= new AbortController();
      const current = () => !signal.aborted && active(grant) && read()?.sealed === grant.sealed;
      return {
        current,
        async request(channel: WorkBotMediaIpc, input: unknown, turn?: AbortSignal) {
          if (!current()) throw new Error(Failure.Session);
          const response = await client.requestMedia(grant, channel, input,
            AbortSignal.any([signal, AbortSignal.timeout(60_000), ...(turn ? [turn] : [])]));
          if (response.status === 401 && current()) {
            retire();
            deps.onExpired();
          }
          return response;
        },
      };
    },
    sharedEndpoint() {
      const grant = read();
      return grant && active(grant) && client ? client.sharedEndpoint(grant) : null;
    },
    async requestShared(endpoint: string, body: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
      const grant = read();
      if (!grant || !active(grant) || !client) throw new Error(Failure.Unavailable);
      const response = await client.requestShared(grant, endpoint, body, signal);
      if (response.status === 401 && read()?.sealed === grant.sealed) {
        retire();
        deps.onExpired();
      }
      return response;
    },
    voiceSession() {
      const grant = read();
      if (!client || !grant || !active(grant)) return null;
      const { signal } = voiceLifetime ??= new AbortController();
      const current = () => !signal.aborted && active(grant) && read()?.sealed === grant.sealed;
      return {
        current,
        async request(kind: 'asr' | 'tts', body: string | Uint8Array<ArrayBuffer>, turn: AbortSignal) {
          if (!current()) throw new Error(Failure.Session);
          const response = await client.requestVoice(grant, kind, body, AbortSignal.any([
            signal, turn, ...(kind === 'asr' ? [AbortSignal.timeout(50_000)] : []),
          ]));
          if (!current()) {
            await response.body?.cancel();
            throw new Error(Failure.Session);
          }
          return response;
        },
      };
    },
    logout(grant: WorkBotGrant) {
      retire();
      if (client) void client.logout(grant);
    },
  };
}
