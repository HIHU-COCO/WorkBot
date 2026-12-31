import {
  MediaKind, MediaRatio, MediaStatus, WorkBotMediaError as Failure, type WorkBotMediaInput, type WorkBotMediaJob, type WorkBotMediaList,
} from '../../shared/workbotMedia';
import { WorkBotMediaIpc as Ipc } from '../../shared/workbotMedia/constants';

const jobsPath = '/api/workbot/media/jobs';
const maxFileBytes = 24 * 1024 * 1024;
const maxJsonBytes = 128 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mime = { Json: 'application/json', Png: 'image/png', Mp4: 'video/mp4' } as const;
const statusErrors: Partial<Record<number, Failure>> = {
  400: Failure.Invalid, 401: Failure.Auth, 404: Failure.Missing, 409: Failure.Busy, 429: Failure.Rate,
};

export class MediaRequestError extends Error {
  constructor(readonly code: Failure = Failure.Unavailable) {
    super(code);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fields(value: unknown) {
  if (!record(value)) return null;
  const { kind, ratio, prompt } = value;
  if (kind !== MediaKind.Image && kind !== MediaKind.Video) return null;
  if (ratio !== MediaRatio.Landscape && ratio !== MediaRatio.Portrait
      && !(ratio === MediaRatio.Square && kind === MediaKind.Image)) return null;
  if (typeof prompt !== 'string' || prompt.length > 2400 || !prompt.trim() || Array.from(prompt).length > 1200
      || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(prompt)) return null;
  return { kind, ratio, prompt: prompt.trim() };
}

// The generic DSH audio flag has no independent meaning on the local worker.
// Send only an explicit line of speech and keep it out of job history.
export function workBotMediaInput(input: unknown): WorkBotMediaInput {
  const values = fields(input);
  if (!values || !record(input) || typeof input.requestId !== 'string' || !uuid.test(input.requestId)) {
    throw new MediaRequestError(Failure.Invalid);
  }
  const { requestId, narration, audio } = input;
  if (audio !== undefined && audio !== (narration !== undefined)) throw new MediaRequestError(Failure.Invalid);
  if (narration === undefined) return { ...values, requestId };
  if (values.kind !== MediaKind.Video || typeof narration !== 'string' || /[\p{Cc}\p{Cs}]/u.test(narration)
      || !narration.trim() || [...narration.trim()].length > 80) throw new MediaRequestError(Failure.Invalid);
  return { ...values, kind: MediaKind.Video, requestId, narration: narration.trim() };
}

// Build only the five supported operations. No renderer-supplied headers, path,
// query, credentials or provider options can accompany an authenticated request.
export function mediaRequest(channel: Ipc, input: unknown): { path: string; body?: string } {
  if (channel === Ipc.List) return { path: jobsPath };
  if (channel === Ipc.Create) return { path: jobsPath, body: JSON.stringify(workBotMediaInput(input)) };
  if (typeof input === 'string' && uuid.test(input)) {
    const path = jobsPath + '/' + input;
    if (channel === Ipc.Cancel) return { path: path + '/cancel', body: '{}' };
    if (channel === Ipc.Preview || channel === Ipc.Save) return { path: path + '/file' };
  }
  throw new MediaRequestError(Failure.Invalid);
}

function job(value: unknown): WorkBotMediaJob {
  const values = fields(value);
  if (!record(value) || !values) throw new MediaRequestError();
  const { id, createdAt, progress } = value;
  const status = Object.values(MediaStatus).find(item => item === value.status);
  if (typeof id !== 'string' || !uuid.test(id) || !status
      || typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt <= 0
      || (progress !== undefined && (typeof progress !== 'number' || !Number.isInteger(progress) || progress < 0 || progress > 100))) {
    throw new MediaRequestError();
  }
  return { ...values, id, status, createdAt, ...(typeof progress === 'number' ? { progress } : {}) };
}

async function readBytes(response: Response, allowed: readonly string[], limit: number) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const size = Number(response.headers.get('content-length') ?? 0);
  if (!response.ok || !response.body || !type || !allowed.includes(type)
      || !Number.isSafeInteger(size) || size < 0 || size > limit) {
    void response.body?.cancel().catch(() => {});
    throw new MediaRequestError(statusErrors[response.status]);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new MediaRequestError();
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (size && !response.headers.has('content-encoding') && total !== size) throw new MediaRequestError();
  return { bytes: Buffer.concat(chunks, total), type };
}

export async function readMediaJobs(response: Response, channel: Ipc, input: unknown): Promise<WorkBotMediaList | { job: WorkBotMediaJob }> {
  const { bytes } = await readBytes(response, [mime.Json], maxJsonBytes);
  const data: unknown = JSON.parse(bytes.toString('utf8'));
  if (!record(data)) throw new MediaRequestError();
  if (channel !== Ipc.List) {
    const result = job(data.job);
    if (channel === Ipc.Cancel && result.id !== input) throw new MediaRequestError();
    return { job: result };
  }
  const { images, videos, jobs } = data;
  if (typeof images !== 'boolean' || typeof videos !== 'boolean' || !Array.isArray(jobs) || jobs.length > 12) {
    throw new MediaRequestError();
  }
  return { images, videos, jobs: jobs.map(job) };
}

export async function readMediaFile(response: Response) {
  const { bytes, type } = await readBytes(response, [mime.Png, mime.Mp4], maxFileBytes);
  if (type === mime.Png && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return { bytes, type, extension: 'png' };
  }
  if (type === mime.Mp4 && bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') {
    return { bytes, type, extension: 'mp4' };
  }
  throw new MediaRequestError();
}
