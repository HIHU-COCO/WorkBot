import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

import type { BrowserWindow, Dialog, IpcMain } from 'electron';

import { WorkBotMediaError as Failure } from '../../../shared/workbotMedia';
import { WorkBotMediaIpc as Ipc } from '../../../shared/workbotMedia/constants';
import { MediaRequestError, readMediaFile, readMediaJobs } from '../../libs/workbotMedia';
import type { registerWorkBotAccountHandlers } from '../workbotAccount/handlers';

interface Deps {
  ipcMain: Pick<IpcMain, 'handle'>;
  dialog: Pick<Dialog, 'showSaveDialog'>;
  mainWindow: () => BrowserWindow | null;
  downloadsPath: () => string;
  session: ReturnType<typeof registerWorkBotAccountHandlers>['mediaSession'];
}

// Stage beside the user-selected destination. Failed writes and account changes
// leave any existing file intact, and the renderer cannot provide a local path.
async function saveFile(destination: string, bytes: Buffer, current: () => boolean) {
  const temporary = path.join(path.dirname(destination), '.workbot-' + randomUUID() + '.tmp');
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      if (!current()) throw new MediaRequestError(Failure.Auth);
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    if (!current()) throw new MediaRequestError(Failure.Auth);
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export function registerWorkBotMediaHandlers(deps: Deps) {
  const unauthorized = { ok: false, error: Failure.Auth } as const;
  for (const channel of Object.values(Ipc)) {
    deps.ipcMain.handle(channel, async (event, input: unknown) => {
      const owner = deps.mainWindow();
      const frame = event.senderFrame;
      if (!owner || owner.isDestroyed() || event.sender !== owner.webContents || !frame || frame !== event.sender.mainFrame) {
        return unauthorized;
      }
      const session = deps.session();
      if (!session) return unauthorized;
      const current = () => session.current() && deps.mainWindow() === owner && !owner.isDestroyed()
        && !event.sender.isDestroyed() && event.sender.mainFrame === frame;
      try {
        const response = await session.request(channel, input);
        if (!current()) {
          void response.body?.cancel().catch(() => {});
          return unauthorized;
        }
        if (channel !== Ipc.Preview && channel !== Ipc.Save) {
          const result = await readMediaJobs(response, channel, input);
          return current() ? { ok: true, ...result } : unauthorized;
        }
        const { bytes, type, extension } = await readMediaFile(response);
        if (!current()) return unauthorized;
        if (channel === Ipc.Preview) return { ok: true, dataUrl: 'data:' + type + ';base64,' + bytes.toString('base64') };
        const { canceled, filePath } = await deps.dialog.showSaveDialog(owner, {
          defaultPath: path.join(deps.downloadsPath(), 'WorkBot-' + input + '.' + extension),
          filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
        });
        if (!current()) return unauthorized;
        if (canceled || !filePath) return { ok: false, error: Failure.Cancelled };
        if (!path.isAbsolute(filePath) || path.extname(filePath).toLowerCase() !== '.' + extension) {
          return { ok: false, error: Failure.Invalid };
        }
        await saveFile(filePath, bytes, current);
        return current() ? { ok: true } : unauthorized;
      } catch (error) {
        if (!current()) return unauthorized;
        return { ok: false, error: error instanceof MediaRequestError ? error.code : Failure.Unavailable };
      }
    });
  }
}
