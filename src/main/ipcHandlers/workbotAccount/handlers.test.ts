import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, test, vi } from 'vitest';

import { AuthIpcChannel, AuthSessionStatus } from '../../../shared/auth/constants';
import { WorkBotAuthError } from '../../../shared/auth/workbotAccount';
import { AuthLoginAttempt } from '../../libs/authLoginAttempt';
import { WorkBotAccount, type WorkBotGrant } from '../../libs/workbotAccount';
import { registerWorkBotAccountHandlers } from './handlers';

function fixture() {
  const origin = 'http://127.0.0.1:4310';
  const client = new WorkBotAccount(origin, {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from('test'),
    decryptString: () => '',
  });
  const user = { yid: 'workbot-7', nickname: 'Example', userId: 'workbot-7', accountMode: 'personal', avatarUrl: null } as const;
  const grant = { provider: 'workbot-portal', sealed: 'sealed', expires: Date.now() + 60_000, origin } as const;
  const mainFrame = {};
  const sender = { sender: { id: 3, mainFrame }, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
  let stored: WorkBotGrant | null = null;
  const save = vi.fn((value: WorkBotGrant) => { stored = value; });
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const attempt = new AuthLoginAttempt();
  const onExpired = vi.fn();
  const onVerified = vi.fn();
  const hasOtherAccount = vi.fn(() => false);
  const signIn = vi.spyOn(client, 'signIn').mockResolvedValue({ grant, user });
  const logout = vi.spyOn(client, 'logout').mockResolvedValue();
  const showLogin = vi.fn(() => true);
  const auth = registerWorkBotAccountHandlers({
    showLogin,
    client, attempt, onExpired, onVerified, read: () => stored, hasOtherAccount,
    save, stopBrowser: async () => {}, mainWindowId: () => 3,
    ipcMain: { handle: (name, run) => { handlers.set(name, run); } },
  });
  const submit = (event = sender) => handlers.get(AuthIpcChannel.WorkBotSignIn)!(event, {});
  const request = (event = sender) => handlers.get(AuthIpcChannel.RequestWorkBotLogin)!(event);
  return { client, signIn, auth, submit, attempt, user, grant, save, onVerified, onExpired, hasOtherAccount, sender, logout, request, showLogin };
}

describe('desktop WorkBot session boundaries', () => {
  test('only verified accounts can use voice and logout aborts outstanding requests', async () => {
    const { auth, client, save, submit, grant } = fixture();
    const voice = vi.spyOn(client, 'requestVoice').mockResolvedValue(Response.json({ text: 'ok' }));
    save(grant);
    expect(auth.voiceSession()).toBeNull();
    await submit();
    const session = auth.voiceSession()!;
    const turn = new AbortController();
    await session.request('asr', new Uint8Array(4000), turn.signal);
    const signal = voice.mock.calls[0][3];
    expect(signal.aborted).toBe(false);
    auth.logout(grant);
    expect(signal.aborted).toBe(true);
    expect(session.current()).toBe(false);
    await expect(session.request('tts', '{}', turn.signal)).rejects.toThrow(WorkBotAuthError.Session);
    expect(voice).toHaveBeenCalledOnce();
  });

  test('a companion may request the main form without receiving login privileges', async () => {
    const { request, showLogin, sender, submit, hasOtherAccount, signIn } = fixture();
    const companion = { ...sender, sender: { ...sender.sender, id: 4 } } as IpcMainInvokeEvent;
    expect(request(companion)).toBe(true);
    await expect(submit(companion)).resolves.toMatchObject({ success: false });
    expect(request({ ...sender, senderFrame: null } as IpcMainInvokeEvent)).toBe(false);
    hasOtherAccount.mockReturnValue(true);
    expect(request()).toBe(false);
    expect(showLogin).toHaveBeenCalledOnce();
    expect(signIn).not.toHaveBeenCalled();
  });
  test('only the primary renderer frame may initiate email login', async () => {
    const { submit, sender, hasOtherAccount, signIn } = fixture();
    await expect(submit({ ...sender, senderFrame: null } as IpcMainInvokeEvent)).resolves.toMatchObject({ success: false });
    hasOtherAccount.mockReturnValue(true);
    await expect(submit()).resolves.toMatchObject({ success: false });
    expect(signIn).not.toHaveBeenCalled();
  });
  test('only a safe profile returns to the renderer, logout closes the gate', async () => {
    const { submit, auth, grant, user, onVerified, logout } = fixture();
    expect(auth.active(grant)).toBe(false);
    await expect(submit()).resolves.toEqual({ success: true, user });
    expect(onVerified).toHaveBeenCalledWith(3);
    expect(auth.active(grant)).toBe(true);
    auth.logout(grant);
    expect(auth.active(grant)).toBe(false);
    expect(logout).toHaveBeenCalledWith(grant);
  });
  test('cancelled requests cannot activate a late session', async () => {
    const { submit, auth, attempt, signIn, grant, user, save, logout } = fixture();
    signIn.mockImplementationOnce(async () => {
      attempt.cancel();
      return { grant, user };
    });
    await expect(submit()).resolves.toEqual({ success: false, error: WorkBotAuthError.Cancelled });
    expect(save).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledWith(grant);
    expect(auth.active(grant)).toBe(false);
  });
  test('a network outage on cold start does not authenticate an unverified session', async () => {
    const { save, client, grant, auth, onVerified } = fixture();
    save(grant);
    vi.spyOn(client, 'restore').mockRejectedValueOnce(new Error(WorkBotAuthError.Unavailable));
    await expect(auth.refresh(grant)).resolves.toMatchObject({ hasCredentials: false, status: AuthSessionStatus.TemporarilyUnavailable });
    expect(auth.active(grant)).toBe(false);
    expect(onVerified).not.toHaveBeenCalled();
  });
  test('refresh updates the catalog only on initial verification or a capability change', async () => {
    const { save, client, grant, user, auth, onVerified } = fixture();
    save(grant);
    vi.spyOn(client, 'restore').mockResolvedValue(user);
    const endpoint = vi.spyOn(client, 'sharedEndpoint').mockReturnValue(null);
    await auth.refresh(grant);
    await auth.refresh(grant);
    expect(onVerified).toHaveBeenCalledOnce();
    endpoint.mockReturnValueOnce(null).mockReturnValue('https://workbot.test/api/workbot/v1/chat/completions');
    await auth.refresh(grant);
    expect(onVerified).toHaveBeenCalledTimes(2);
    vi.spyOn(client, 'requestShared').mockResolvedValue(new Response(null, { status: 401 }));
    await auth.requestShared(auth.sharedEndpoint()!, new Uint8Array(), new AbortController().signal);
    expect(auth.active(grant)).toBe(false);
    expect(auth.sharedEndpoint()).toBeNull();
  });
  test('revocation invalidates a restored grant, even before local expiry', async () => {
    const { save, client, grant, user, auth, onExpired, onVerified } = fixture();
    save(grant);
    vi.spyOn(client, 'restore').mockResolvedValueOnce(user).mockRejectedValueOnce(new Error(WorkBotAuthError.Session));
    await expect(auth.refresh(grant)).resolves.toMatchObject({ success: true, user });
    expect(onVerified).toHaveBeenCalledOnce();
    await expect(auth.refresh(grant)).resolves.toMatchObject({ status: AuthSessionStatus.Expired });
    expect(onExpired).toHaveBeenCalledOnce();
    expect(auth.active(grant)).toBe(false);
  });
});
