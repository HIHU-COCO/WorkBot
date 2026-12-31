import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, onTestFinished, test, vi } from 'vitest';

import {
  isWorkBotUserId, MediaKind, MediaRatio, MediaStatus, WorkBotMediaError as Failure, type WorkBotMediaInput,
} from '../../../shared/workbotMedia';
import { WorkBotMediaIpc as Ipc } from '../../../shared/workbotMedia/constants';
import { AuthLoginAttempt } from '../../libs/authLoginAttempt';
import { WorkBotAccount, type WorkBotGrant } from '../../libs/workbotAccount';
import { registerWorkBotAccountHandlers } from '../workbotAccount/handlers';
import { registerWorkBotMediaHandlers } from './handlers';

const origin = 'https://accounts.workbot.test';
const endpoint = origin + '/api/workbot/media/jobs';
const id = '00000000-daaa-4402-909f-43b1cba13e22';
const session = 'x'.repeat(43);
const input: WorkBotMediaInput = { kind: MediaKind.Image, ratio: MediaRatio.Square, prompt: 'Lake', requestId: id };
const job = { id, kind: input.kind, ratio: input.ratio, prompt: input.prompt, status: MediaStatus.Running, createdAt: 1, progress: 50 };
const list = { images: true, videos: false, jobs: [job] };
const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const mp4 = Buffer.from('0000000c6674797069736f6d', 'hex');
const file = (data = png, type = 'image/png') => new Response(data, { headers: { 'Content-Type': type } });
const unauthorized = { ok: false, error: Failure.Auth };
const unavailable = { ok: false, error: Failure.Unavailable };

async function fixture(verified = true) {
  const expires = Date.now() + 60_000;
  const grant = { provider: 'workbot-portal', origin, expires, sealed: 'sealed' } as const;
  let stored: WorkBotGrant | null = grant;
  const request = vi.fn<typeof fetch>();
  const client = new WorkBotAccount(origin, {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from('test'),
    decryptString: () => JSON.stringify({ session, origin, expires }),
  }, request);
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const ipcMain: Pick<IpcMain, 'handle'> = { handle: (name, run) => { handlers.set(name, run); } };
  const onExpired = vi.fn();
  const auth = registerWorkBotAccountHandlers({
    ipcMain, client, onExpired, attempt: new AuthLoginAttempt(), read: () => stored, hasOtherAccount: () => false,
    mainWindowId: () => 3, showLogin: () => false, stopBrowser: async () => {}, save: vi.fn(), onVerified: vi.fn(),
  });
  onTestFinished(auth.retire);
  if (verified) {
    request.mockResolvedValueOnce(Response.json({ user: { id: 1, name: 'Sample' } }));
    const result = await auth.refresh(grant);
    expect(result.success && 'user' in result && isWorkBotUserId(result.user.userId)).toBe(true);
    request.mockClear();
  }
  const sender = { id: 3, mainFrame: {}, isDestroyed: () => false };
  const owner = { webContents: sender, isDestroyed: () => false } as unknown as BrowserWindow;
  const event = { sender, senderFrame: sender.mainFrame } as unknown as IpcMainInvokeEvent;
  const showSaveDialog = vi.fn();
  registerWorkBotMediaHandlers({
    ipcMain, session: auth.mediaSession, mainWindow: () => owner, downloadsPath: tmpdir, dialog: { showSaveDialog },
  });
  return {
    request, onExpired, event, showSaveDialog, retire: auth.retire,
    changeAccount: () => { stored = { ...grant, sealed: 'new-owner' }; },
    invoke: (channel: Ipc, value?: unknown, source = event) => handlers.get(channel)!(source, value),
  };
}

describe('WorkBot media IPC', () => {
  test('requires a verified grant and the main frame of the main desktop window', async () => {
    const cold = await fixture(false);
    await expect(cold.invoke(Ipc.List)).resolves.toEqual(unauthorized);
    expect(cold.request).not.toHaveBeenCalled();
    const { invoke, event, request } = await fixture();
    await expect(invoke(Ipc.List, null, { ...event, senderFrame: null } as IpcMainInvokeEvent)).resolves.toEqual(unauthorized);
    await expect(invoke(Ipc.List, null, { ...event, sender: {} } as IpcMainInvokeEvent)).resolves.toEqual(unauthorized);
    expect(request).not.toHaveBeenCalled();
  });
  test('uses only the issuer and a session header, and projects both request and response fields', async () => {
    const { invoke, request } = await fixture();
    request.mockResolvedValueOnce(Response.json({ ...list, secret: 'private', jobs: [{ ...job, token: session }] }))
      .mockResolvedValueOnce(Response.json({ job })).mockResolvedValueOnce(Response.json({ job }));
    await expect(invoke(Ipc.List)).resolves.toEqual({ ok: true, ...list });
    await expect(invoke(Ipc.Create, { ...input, url: 'https://external.test', secret: 'ignored' })).resolves.toEqual({ ok: true, job });
    await expect(invoke(Ipc.Cancel, id)).resolves.toEqual({ ok: true, job });
    expect(request.mock.calls.map(([url]) => url)).toEqual([endpoint, endpoint, endpoint + '/' + id + '/cancel']);
    const options = request.mock.calls.map(([, init]) => init!);
    expect(options[0]).toMatchObject({ method: 'GET', headers: { 'X-WorkBot-Session': session }, redirect: 'error', credentials: 'omit' });
    expect(options[1].headers).toEqual({ 'Content-Type': 'application/json', 'X-WorkBot-Session': session });
    expect(JSON.parse(String(options[1].body))).toEqual(input);
    expect(options[2]).toMatchObject({ method: 'POST', body: '{}' });
  });
  test('validates video narration as text, counts code points and keeps speech out of the returned job', async () => {
    const { invoke, request } = await fixture();
    const video = { ...input, kind: MediaKind.Video, ratio: MediaRatio.Portrait };
    const invalid = { ok: false, error: Failure.Invalid };
    await expect(invoke(Ipc.Create, { ...input, narration: 'read' })).resolves.toEqual(invalid);
    for (const narration of [false, {}, null, '  ', 'a\nb', 'a\t', 'a\u0085b', '\udfff', '🌊'.repeat(81)]) {
      await expect(invoke(Ipc.Create, { ...video, narration })).resolves.toEqual(invalid);
    }
    expect(request).not.toHaveBeenCalled();
    const line = '🌊'.repeat(80);
    const videoJob = { ...job, kind: video.kind, ratio: video.ratio };
    request.mockResolvedValueOnce(Response.json({ job: { ...videoJob, narration: line } }));
    await expect(invoke(Ipc.Create, { ...video, narration: '  ' + line + '  ' })).resolves.toEqual({ ok: true, job: videoJob });
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ ...video, narration: line });
  });
  test('rejects malformed IDs, media combinations and oversized prompts before sending', async () => {
    const { invoke, request } = await fixture();
    const invalid = { ok: false, error: Failure.Invalid };
    for (const bad of [{ kind: MediaKind.Video }, { prompt: '   ' }, { prompt: 'a'.repeat(1201) },
      { prompt: 'a\0' }, { prompt: '\ud800' }, { requestId: 'fake' }]) {
      await expect(invoke(Ipc.Create, { ...input, ...bad })).resolves.toEqual(invalid);
    }
    for (const op of [Ipc.Preview, Ipc.Save, Ipc.Cancel]) {
      await expect(invoke(op, '../' + id)).resolves.toEqual(invalid);
    }
    expect(request).not.toHaveBeenCalled();
  });
  test('rejects malformed server data and never returns upstream error text', async () => {
    const { invoke, request } = await fixture();
    request.mockResolvedValueOnce(Response.json({ ...list, jobs: [{ ...job, progress: 101 }] }))
      .mockResolvedValueOnce(Response.json({ ...list, jobs: Array(13).fill(job) }))
      .mockRejectedValueOnce(new Error('secret'));
    for (let i = 0; i < 3; i++) await expect(invoke(Ipc.List)).resolves.toEqual(unavailable);
    for (const [status, error] of [[400, Failure.Invalid], [404, Failure.Missing], [409, Failure.Busy],
      [429, Failure.Rate], [503, Failure.Unavailable]] as const) {
      request.mockResolvedValueOnce(new Response('private', { status }));
      await expect(invoke(Ipc.List)).resolves.toEqual({ ok: false, error });
    }
  });
  test('revokes a current grant on 401 but ignores a late 401 for the previous account', async () => {
    for (const stale of [false, true]) {
      const { invoke, request, changeAccount, onExpired } = await fixture();
      request.mockImplementationOnce(async () => {
        if (stale) changeAccount();
        return new Response(null, { status: 401 });
      });
      await expect(invoke(Ipc.List)).resolves.toEqual(unauthorized);
      expect(onExpired).toHaveBeenCalledTimes(stale ? 0 : 1);
      await expect(invoke(Ipc.List)).resolves.toEqual(unauthorized);
      expect(request).toHaveBeenCalledOnce();
    }
  });
  test('logout aborts in-flight downloads and drops even a late successful response', async () => {
    const { invoke, request, retire } = await fixture();
    request.mockImplementationOnce(async () => {
      retire();
      return file();
    });
    await expect(invoke(Ipc.Preview, id)).resolves.toEqual(unauthorized);
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
  test('only accepts bounded PNG and MP4 downloads with matching signatures', async () => {
    const { invoke, request } = await fixture();
    for (const [bytes, type] of [[png, 'image/png'], [mp4, 'video/mp4']] as const) {
      request.mockResolvedValueOnce(file(bytes, type));
      await expect(invoke(Ipc.Preview, id)).resolves.toEqual({ ok: true, dataUrl: 'data:' + type + ';base64,' + bytes.toString('base64') });
    }
    const large = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(png);
        const chunk = new Uint8Array(1024 * 1024);
        for (let i = 0; i < 24; i++) controller.enqueue(chunk);
      },
    });
    for (const bad of [file(png, 'text/html'), file(mp4), file(png, 'video/mp4'),
      new Response(large, { headers: { 'Content-Type': 'image/png' } })]) {
      request.mockResolvedValueOnce(bad);
      await expect(invoke(Ipc.Preview, id)).resolves.toEqual(unavailable);
    }
  });
  test('uses the native save dialog, checks the extension and rechecks the owner before writing', async () => {
    const { invoke, request, showSaveDialog, changeAccount } = await fixture();
    const dir = await mkdtemp(path.join(tmpdir(), 'workbot-media-test-'));
    const filePath = path.join(dir, 'image.png');
    try {
      request.mockImplementation(async () => file());
      showSaveDialog.mockResolvedValueOnce({ canceled: true })
        .mockResolvedValueOnce({ filePath: filePath + '.exe' })
        .mockResolvedValueOnce({ filePath })
        .mockImplementationOnce(async () => { changeAccount(); return { filePath: path.join(dir, 'wrong.png') }; });
      await expect(invoke(Ipc.Save, id)).resolves.toEqual({ ok: false, error: Failure.Cancelled });
      await expect(invoke(Ipc.Save, id)).resolves.toEqual({ ok: false, error: Failure.Invalid });
      await expect(invoke(Ipc.Save, id)).resolves.toEqual({ ok: true });
      await expect(invoke(Ipc.Save, id)).resolves.toEqual(unauthorized);
      expect(await readdir(dir)).toEqual(['image.png']);
      expect(await readFile(filePath)).toEqual(png);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
