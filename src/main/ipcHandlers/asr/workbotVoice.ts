import { randomUUID } from 'node:crypto';

import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

import { AsrApiCode, AsrIpcChannel, type DictationResult } from '../../../shared/asr/constants';

export interface VoiceSession {
  current(): boolean;
  request(kind: 'asr' | 'tts', body: string | Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<Response>;
}

export function createRecorder(getSession: () => VoiceSession | null) {
  let active: { id: string; session: VoiceSession; controller: AbortController; expires: number; submitted: boolean } | undefined;
  const cancel = (id: string) => {
    if (active?.id === id && active) {
      active.controller.abort();
      active = undefined;
    }
  };
  return {
    start() {
      if (active) cancel(active.id);
      const session = getSession();
      if (!session?.current()) return '';
      const id = randomUUID();
      active = { id, session, controller: new AbortController(), expires: Date.now() + 120_000, submitted: false };
      return id;
    },
    async finish(id: string, pcm: unknown): Promise<DictationResult> {
      const turn = active;
      if (!turn || turn.id !== id || turn.submitted) return { code: AsrApiCode.AudioInvalid };
      turn.submitted = true;
      try {
        if (!turn.session.current() || Date.now() > turn.expires) return { code: AsrApiCode.Unauthorized };
        if (!(pcm instanceof Uint8Array) || pcm.byteLength < 4000 || pcm.byteLength > 62 * 32000 || pcm.length % 2) {
          return { code: AsrApiCode.AudioInvalid };
        }
        const result = await turn.session.request('asr', new Uint8Array(pcm), turn.controller.signal);
        if (result.status === 401) return { code: AsrApiCode.Unauthorized };
        if (result.status === 429) return { code: AsrApiCode.UpstreamRateLimited };
        if (!result.ok) return { code: AsrApiCode.UpstreamError };
        const data = await result.json() as { text?: unknown };
        if (active !== turn || !turn.session.current()) return { code: AsrApiCode.UpstreamError };
        if (typeof data?.text !== 'string' || !data.text.trim()) return { code: AsrApiCode.RecognitionFailed };
        return { text: data.text.trim() };
      } catch {
        return { code: AsrApiCode.UpstreamError };
      } finally {
        cancel(id);
      }
    },
    cancel,
  };
}

export function registerWorkBotDictation(ipc: Pick<IpcMain, 'handle'>, main: () => BrowserWindow | null,
  usesPortal: () => boolean, session: () => VoiceSession | null) {
  const recorder = createRecorder(session);
  const trusted = (event: IpcMainInvokeEvent) => {
    const win = main();
    return win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame;
  };
  ipc.handle(AsrIpcChannel.BeginDictation, event => {
    if (!usesPortal()) return null;
    return trusted(event) ? recorder.start() : '';
  });
  ipc.handle(AsrIpcChannel.FinishDictation, (event, id, pcm) => trusted(event)
    ? recorder.finish(id, pcm) : { code: AsrApiCode.Unauthorized });
  ipc.handle(AsrIpcChannel.CancelDictation, (event, id) => { if (trusted(event)) recorder.cancel(id); });
}
