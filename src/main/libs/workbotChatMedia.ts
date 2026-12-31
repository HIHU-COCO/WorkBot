import { createHash } from 'node:crypto';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { MediaDeliveryStatus, MediaProtocol, MediaTaskPhase, MediaTaskStatus } from '../../shared/media/constants';
import { MediaPreferenceMode, MediaSelectionMode } from '../../shared/media/defaultPolicy';
import {
  MediaKind, MediaRatio, MediaStatus, WORKBOT_IMAGE_MODEL_ID, WORKBOT_VIDEO_MODEL_ID,
  WorkBotMediaError as Failure, type WorkBotMediaJob,
} from '../../shared/workbotMedia';
import { WorkBotMediaIpc as Ipc } from '../../shared/workbotMedia/constants';
import { MediaGenerationAction as Action, MediaGenerationTool, type MediaSelectionState } from '../mediaGenerationPolicy';
import type { MediaGenerationRequest, MediaGenerationResponse } from './hostBridgeTypes';
import { MediaRequestError, readMediaFile, readMediaJobs, workBotMediaInput } from './workbotMedia';

interface ChatMediaDeps {
  request: MediaGenerationRequest;
  sessionId: string;
  turnId?: string;
  cwd: string;
  selection?: MediaSelectionState;
  session: {
    current(): boolean;
    request(channel: Ipc, input: unknown, signal?: AbortSignal): Promise<Response>;
  };
  current(): boolean;
  signal?: AbortSignal;
  onJob?: (job: WorkBotMediaJob) => void;
  pollIntervalMs?: number;
}

// The account's list also contains jobs from other conversations. Never let
// the model enumerate them, cancel them, or import their files by guessing an ID.
interface ChatTask {
  sessionId: string;
  kind: MediaKind;
  cwd: string;
  saving?: Promise<string>;
}
const tasks = new Map<string, ChatTask>();
const models = { [MediaKind.Image]: WORKBOT_IMAGE_MODEL_ID, [MediaKind.Video]: WORKBOT_VIDEO_MODEL_ID };
const text = (value: string) => [{ type: 'text', text: value }];
const failed = (message: string, details = {}) => ({
  isError: true, content: text(message), details: { status: MediaTaskStatus.Failed, ...details },
});

// A retried tool invocation in the same user turn must resolve to the same
// worker nonce, even if the assistant issued another tool-call ID.
function nonce(sessionId: string, turn: string, kind: MediaKind) {
  const hex = createHash('sha256').update(JSON.stringify([sessionId, turn, kind])).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

function ratioFor(kind: MediaKind, args: Record<string, unknown>) {
  for (const value of [args.aspectRatio, args.size, args.imageSize, args.resolution]) {
    if (typeof value !== 'string') continue;
    const label = value.trim().toLowerCase();
    if (label === MediaRatio.Landscape || label === MediaRatio.Portrait || label === MediaRatio.Square) return label;
    const match = /^(\d+(?:\.\d+)?)\s*[:x×*]\s*(\d+(?:\.\d+)?)$/i.exec(label);
    if (!match || !Number(match[1]) || !Number(match[2])) continue;
    const ratio = Number(match[1]) / Number(match[2]);
    return ratio > 1 ? MediaRatio.Landscape : ratio < 1 ? MediaRatio.Portrait : MediaRatio.Square;
  }
  return kind === MediaKind.Video ? MediaRatio.Landscape : MediaRatio.Square;
}

const allowedFields = new Set([
  'action', 'model', 'prompt', 'aspectRatio', 'size', 'resolution', 'imageSize', 'filename',
  'n', 'durationSeconds', 'waitForResult', 'outputFormat', 'quality', 'audio', 'narration',
]);

async function saveResult(
  task: ChatTask, id: string, session: ChatMediaDeps['session'], signal: AbortSignal, check: () => void,
) {
  check();
  const { bytes, type, extension } = await readMediaFile(await session.request(Ipc.Preview, id, signal));
  check();
  if ((task.kind === MediaKind.Image) !== (type === 'image/png')) throw new MediaRequestError();
  if (await realpath(task.cwd) !== task.cwd) throw new MediaRequestError();
  // Ignore the model's filename entirely. Exclusive creation protects existing
  // files and symlinks, including those planted before the download completed.
  for (let suffix = 0; suffix < 10; suffix++) {
    const filename = 'WorkBot-' + id + (suffix ? '-' + suffix : '') + '.' + extension;
    const destination = path.join(task.cwd, filename);
    check();
    const handle = await open(destination, 'wx', 0o600).catch((error): null => {
      if (error.code !== 'EEXIST') throw error;
      return null;
    });
    if (!handle) continue;
    try {
      try {
        check();
        await handle.writeFile(bytes, { signal });
      } finally {
        await handle.close();
      }
      check();
      return destination;
    } catch (error) {
      await unlink(destination).catch(() => {});
      throw error;
    }
  }
  throw new MediaRequestError();
}

export function workBotChatJobDetails(job: WorkBotMediaJob) {
  const queued = job.status === MediaStatus.Queued;
  const running = job.status === MediaStatus.Running;
  return {
    protocolVersion: MediaProtocol.Durable, taskId: job.id, clientStartedAt: job.createdAt,
    mediaType: job.kind, model: models[job.kind], progress: job.progress,
    status: queued ? MediaTaskStatus.Pending : running ? MediaTaskStatus.Processing : job.status,
    phase: queued ? MediaTaskPhase.Queued : running ? MediaTaskPhase.Generating : MediaTaskPhase.Finished,
    ...(job.status === MediaStatus.Succeeded ? { deliveryStatus: MediaDeliveryStatus.Pending } : {}),
  };
}

export async function runWorkBotChatMedia(deps: ChatMediaDeps): Promise<MediaGenerationResponse> {
  const { request, session, sessionId, selection } = deps;
  const { args, tool, context } = request;
  const action = args.action ?? Action.Generate;
  const kind = tool === MediaGenerationTool.Image ? MediaKind.Image
    : tool === MediaGenerationTool.Video ? MediaKind.Video : null;
  const image = kind === MediaKind.Image;
  const selected = (image ? selection?.imageModelId : selection?.videoModelId)
    ?? (selection?.mode === kind ? selection?.modelId : undefined);
  const preference = image ? selection?.imagePreference : selection?.videoPreference;
  if (!kind || !selection || (selection.mode !== kind && selection.mode !== MediaSelectionMode.Auto)
      || preference === MediaPreferenceMode.Off || selected !== models[kind] || (args.model && args.model !== selected)
      || !sessionId.trim() || !context.toolCallId?.trim() || context.runId) {
    return failed('This WorkBot media tool is unavailable for the current conversation. Do not retry.');
  }
  const signal = AbortSignal.any([...(request.signal ? [request.signal] : []), ...(deps.signal ? [deps.signal] : [])]);
  const current = () => session.current() && deps.current();
  const check = () => {
    if (!current()) throw new MediaRequestError(Failure.Auth);
    signal.throwIfAborted();
  };
  async function list() {
    check();
    const data = await readMediaJobs(await session.request(Ipc.List, undefined, signal), Ipc.List, undefined);
    check();
    if (!('jobs' in data)) throw new MediaRequestError();
    return data;
  }
  let job: WorkBotMediaJob | undefined;
  try {
    check();
    if (action === Action.List) {
      const catalog = await list();
      const available = image ? catalog.images : catalog.videos;
      const formats = image ? 'square, landscape, portrait'
        : 'landscape, portrait, about 3 seconds. Silent by default. Optional narration is one short spoken line, without music or effects';
      return { content: text(available ? selected + ': text only, one output, ' + formats + '.' : 'No available model.') };
    }
    if (!path.isAbsolute(deps.cwd) || /^[\\/]{2}/.test(deps.cwd)) throw new MediaRequestError(Failure.Invalid);
    const cwd = await realpath(deps.cwd);
    if (!(await lstat(deps.cwd)).isDirectory()) throw new MediaRequestError(Failure.Invalid);
    check();
    if (action === Action.Generate) {
      if (Object.keys(args).some(key => !allowedFields.has(key)) || (args.n !== undefined && args.n !== 1)) {
        return failed('WorkBot supports one text-only output. Reference inputs and editing are unsupported. Do not retry.');
      }
      const input = workBotMediaInput({
        kind, ratio: ratioFor(kind, args), prompt: args.prompt,
        audio: args.audio, narration: args.narration,
        requestId: nonce(sessionId, deps.turnId || context.toolCallId, kind),
      });
      const result = await readMediaJobs(await session.request(Ipc.Create, input, signal), Ipc.Create, input);
      if (!('job' in result) || result.job.kind !== kind) throw new MediaRequestError();
      job = result.job;
      check();
      if (!tasks.has(job.id)) {
        if (tasks.size >= 512) tasks.delete(tasks.keys().next().value!);
        tasks.set(job.id, { sessionId, kind, cwd });
      }
    } else if (action === Action.Status || action === Action.Cancel) {
      const id = args.taskId;
      const known = typeof id === 'string' && tasks.get(id);
      if (!known || known.sessionId !== sessionId || known.kind !== kind || known.cwd !== cwd) throw new MediaRequestError(Failure.Missing);
      if (action === Action.Cancel) {
        const result = await readMediaJobs(await session.request(Ipc.Cancel, id, signal), Ipc.Cancel, id);
        check();
        if (!('job' in result) || result.job.kind !== kind) throw new MediaRequestError();
        return { content: text('WorkBot task status: ' + result.job.status), details: workBotChatJobDetails(result.job) };
      }
      job = (await list()).jobs.find(item => item.id === id && item.kind === kind);
    }
    if (!job) throw new MediaRequestError(Failure.Missing);
    const id = job.id;
    const task = tasks.get(id);
    if (!task || task.sessionId !== sessionId || task.kind !== kind || task.cwd !== cwd) throw new MediaRequestError(Failure.Auth);
    const deadline = Date.now() + 29 * 60_000;
    while (true) {
      check();
      deps.onJob?.(job);
      check();
      if (job.status !== MediaStatus.Queued && job.status !== MediaStatus.Running) break;
      if (Date.now() >= deadline) {
        return { content: text('Still running. Use status with taskId ' + id + '. Never resubmit.'), details: workBotChatJobDetails(job) };
      }
      await delay(deps.pollIntervalMs ?? 3000, undefined, { signal });
      const next = (await list()).jobs.find(item => item.id === id && item.kind === kind);
      if (!next) throw new MediaRequestError(Failure.Missing);
      job = next;
    }
    if (job.status !== MediaStatus.Succeeded) return failed('WorkBot task ' + job.status + '. Do not retry.', workBotChatJobDetails(job));
    // A status retry can follow a moved or deleted output. Never present a
    // dangling link or follow a symlink put in the original file's place.
    const prior = task.saving;
    if (prior) {
      const existing = await lstat(await prior).catch((): undefined => undefined);
      check();
      if (task.saving === prior && !existing?.isFile()) task.saving = undefined;
    }
    task.saving ??= saveResult(task, id, session, signal, check).catch(error => {
      task.saving = undefined;
      throw error;
    });
    const filePath = await task.saving;
    check();
    const filename = path.basename(filePath);
    const url = pathToFileURL(filePath).href.replaceAll('(', '%28').replaceAll(')', '%29');
    const asset = { type: kind, filename, filePath, localPath: filePath, originalUrl: url, url,
      mimeType: image ? 'image/png' : 'video/mp4', outputIndex: 0 };
    return {
      content: text('Saved. Reply with this exact file link and do not resubmit:\n[' + filename + '](' + url + ')'),
      details: { ...workBotChatJobDetails(job), assets: [asset], resultUrls: [url], deliveryStatus: MediaDeliveryStatus.Saved },
    };
  } catch (error) {
    if (session.current() && signal.aborted) {
      if (job && action === Action.Generate && (job.status === MediaStatus.Queued || job.status === MediaStatus.Running)) {
        try {
          const response = await session.request(Ipc.Cancel, job.id, AbortSignal.timeout(4000));
          await response.body?.cancel();
        } catch { /* Cancellation is best-effort when the service is offline. */ }
      }
      return failed('The request was stopped. Do not retry.', {
        ...(job ? workBotChatJobDetails(job) : {}), status: MediaTaskStatus.Cancelled, deliveryStatus: MediaDeliveryStatus.Failed,
      });
    }
    if (!current()) return failed('The signed-in account or conversation changed. Do not retry.');
    const reason = error instanceof MediaRequestError ? error.code : Failure.Unavailable;
    return failed('WorkBot media request failed (' + reason + '). Do not submit another job.',
      job ? { ...workBotChatJobDetails(job), status: MediaTaskStatus.Failed, deliveryStatus: MediaDeliveryStatus.Failed } : {});
  }
}
