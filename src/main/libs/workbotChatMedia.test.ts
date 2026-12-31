import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, onTestFinished, test, vi } from 'vitest';

import { buildManagedSessionKey } from '../../shared/cowork/managedSessionKey';
import { MediaDeliveryStatus, MediaProtocol, MediaTaskPhase, MediaTaskStatus } from '../../shared/media/constants';
import { MediaPreferenceMode, MediaSelectionMode } from '../../shared/media/defaultPolicy';
import {
  MediaKind, MediaRatio, MediaStatus, WORKBOT_IMAGE_MODEL_ID, WORKBOT_VIDEO_MODEL_ID,
  type WorkBotMediaInput, type WorkBotMediaJob,
} from '../../shared/workbotMedia';
import { WorkBotMediaIpc as Ipc } from '../../shared/workbotMedia/constants';
import { MediaGenerationAction as Action, MediaGenerationTool } from '../mediaGenerationPolicy';
import { runWorkBotChatMedia, workBotChatJobDetails } from './workbotChatMedia';

const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const mp4 = Buffer.from('0000000c6674797069736f6d', 'hex');
const data = (video = false) => new Response(video ? mp4 : png, {
  headers: { 'Content-Type': video ? 'video/mp4' : 'image/png' },
});

async function fixture(video = false) {
  const cwd = await realpath(await mkdtemp(path.join(tmpdir(), 'workbot (chat) ')));
  onTestFinished(() => rm(cwd, { recursive: true, force: true }));
  const sessionId = randomUUID();
  const turn = new AbortController();
  const request = vi.fn<(channel: Ipc, input: unknown, signal?: AbortSignal) => Promise<Response>>();
  const job: WorkBotMediaJob = {
    id: randomUUID(), kind: video ? MediaKind.Video : MediaKind.Image, createdAt: Date.now(), prompt: '一片湖',
    ratio: video ? MediaRatio.Portrait : MediaRatio.Landscape, status: MediaStatus.Succeeded, progress: 100,
  };
  const deps: Parameters<typeof runWorkBotChatMedia>[0] = {
    cwd, sessionId, turnId: randomUUID(), pollIntervalMs: 0, onJob: vi.fn(), signal: turn.signal,
    session: { current: () => true, request }, current: () => !turn.signal.aborted,
    selection: { mode: MediaSelectionMode.Auto, imageModelId: WORKBOT_IMAGE_MODEL_ID, videoModelId: WORKBOT_VIDEO_MODEL_ID },
    request: {
      context: { sessionKey: buildManagedSessionKey(sessionId), toolCallId: 'test-call' },
      tool: video ? MediaGenerationTool.Video : MediaGenerationTool.Image,
      args: { prompt: job.prompt, ...(video ? { aspectRatio: '9:16', audio: false, durationSeconds: 3 } : { size: '1536x1024' }) },
    },
  };
  const list = (status: MediaStatus = job.status) => Response.json({
    images: true, videos: true, jobs: [{ ...job, status }, { ...job, id: randomUUID(), prompt: 'other conversation' }],
  });
  return { deps, request, job, list, turn };
}

describe('WorkBot media in a desktop conversation', () => {
  test.each([undefined, true])('forwards a trimmed spoken line without audio flags (audio=%s)', async audio => {
    const { deps, job, request } = await fixture(true);
    const narration = '每一滴水都值得珍惜';
    deps.request.args = { prompt: job.prompt, audio, narration: '  ' + narration + '  ', aspectRatio: '9:16' };
    request.mockResolvedValueOnce(Response.json({ job })).mockResolvedValueOnce(data(true));
    const result = await runWorkBotChatMedia(deps);
    expect(result.details?.deliveryStatus).toBe(MediaDeliveryStatus.Saved);
    expect(request.mock.calls[0][1]).toEqual({
      kind: job.kind, ratio: job.ratio, prompt: job.prompt, requestId: expect.any(String), narration,
    });
    expect(JSON.stringify(result)).not.toContain(narration);
  });
  test('keeps videos silent by default and rejects conflicting audio and narration before creating jobs', async () => {
    const { deps, job, request } = await fixture(true);
    for (const patch of [{ audio: true }, { audio: false, narration: 'Listen' }, { audio: 'true', narration: 'Listen' },
      { narration: '' }, { narration: '   ' }, { narration: null }, { narration: 'one\ntwo' }, { narration: '超'.repeat(81) }]) {
      deps.request.args = { prompt: job.prompt, ...patch };
      expect((await runWorkBotChatMedia(deps)).isError).toBe(true);
    }
    expect(request).not.toHaveBeenCalled();
    deps.request.args = { prompt: job.prompt, aspectRatio: '9:16' };
    request.mockResolvedValueOnce(Response.json({ job })).mockResolvedValueOnce(data(true));
    expect((await runWorkBotChatMedia(deps)).details?.deliveryStatus).toBe(MediaDeliveryStatus.Saved);
    expect(request.mock.calls[0][1]).toEqual({ kind: job.kind, ratio: job.ratio, prompt: job.prompt, requestId: expect.any(String) });
  });
  test.each([false, true])('waits for the result and returns native workspace assets (video=%s)', async video => {
    const { deps, job, request, list } = await fixture(video);
    const extension = video ? 'mp4' : 'png';
    const filename = 'WorkBot-' + job.id + '.' + extension;
    const existing = path.join(deps.cwd, filename);
    await writeFile(existing, 'existing');
    deps.request.args.filename = '../../untrusted.exe';
    request.mockResolvedValueOnce(Response.json({ job: { ...job, status: MediaStatus.Queued } }))
      .mockResolvedValueOnce(list(MediaStatus.Running)).mockResolvedValueOnce(list()).mockResolvedValueOnce(data(video));
    const response = await runWorkBotChatMedia(deps);
    expect(request.mock.calls.map(([op]) => op)).toEqual([Ipc.Create, Ipc.List, Ipc.List, Ipc.Preview]);
    expect(request.mock.calls[0][1]).toEqual({ kind: job.kind, ratio: job.ratio, prompt: job.prompt, requestId: expect.any(String) });
    expect(request.mock.calls[3][1]).toBe(job.id);
    expect(deps.onJob).toHaveBeenCalledTimes(3);
    expect(workBotChatJobDetails(job)).toMatchObject({ deliveryStatus: MediaDeliveryStatus.Pending });
    expect(workBotChatJobDetails({ ...job, status: MediaStatus.Queued })).toMatchObject({ phase: MediaTaskPhase.Queued });
    const filePath = path.join(deps.cwd, 'WorkBot-' + job.id + '-1.' + extension);
    expect(response.details).toMatchObject({
      protocolVersion: MediaProtocol.Durable, taskId: job.id, status: MediaTaskStatus.Succeeded,
      deliveryStatus: MediaDeliveryStatus.Saved, assets: [{ type: job.kind, filePath, localPath: filePath }],
    });
    expect(response.content[0].text).toContain('](file:///');
    expect(response.content[0].text).toContain('%28chat%29');
    expect(JSON.stringify(response)).not.toMatch(/other conversation|untrusted|base64/);
    expect(await readFile(existing, 'utf8')).toBe('existing');
    expect(await readFile(filePath)).toEqual(video ? mp4 : png);
  });
  test('uses one nonce per turn even if the model repeats the call after an ambiguous response', async () => {
    const { deps, job, request, list } = await fixture();
    request.mockRejectedValueOnce(new Error('secret diagnostic'))
      .mockResolvedValueOnce(Response.json({ job })).mockResolvedValueOnce(data()).mockResolvedValueOnce(list());
    const result = await runWorkBotChatMedia(deps);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('secret diagnostic');
    deps.request.context.toolCallId = 'another-call';
    const saved = await runWorkBotChatMedia(deps);
    expect((request.mock.calls[0][1] as WorkBotMediaInput).requestId).toEqual((request.mock.calls[1][1] as WorkBotMediaInput).requestId);
    deps.request.args = { action: Action.Status, taskId: job.id };
    expect(await runWorkBotChatMedia(deps)).toEqual(saved);
    expect(await readdir(deps.cwd)).toHaveLength(1);
    await rm(path.join(deps.cwd, 'WorkBot-' + job.id + '.png'));
    request.mockResolvedValueOnce(list()).mockResolvedValueOnce(data());
    expect(await runWorkBotChatMedia(deps)).toEqual(saved);
    expect(await readdir(deps.cwd)).toHaveLength(1);
    deps.request.args.action = Action.Cancel;
    expect((await runWorkBotChatMedia({ ...deps, sessionId: 'different' })).isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(6);
  });
  test('reports only capabilities for list and accepts no unbound status or cancel action', async () => {
    const { deps, job, request, list } = await fixture();
    request.mockResolvedValueOnce(list());
    deps.request.args = { action: Action.List };
    const response = await runWorkBotChatMedia(deps);
    expect(response.content[0].text).toContain(WORKBOT_IMAGE_MODEL_ID);
    expect(JSON.stringify(response)).not.toContain('other conversation');
    for (const action of [Action.Cancel, Action.Status]) {
      deps.request.args = { action, taskId: job.id };
      expect((await runWorkBotChatMedia(deps)).isError).toBe(true);
    }
    expect(request).toHaveBeenCalledOnce();
  });
  test('rejects disabled, wrong-model and unsupported requests before any network operation', async () => {
    const { deps, request } = await fixture();
    for (const selection of [undefined, { mode: MediaSelectionMode.None }, { mode: MediaSelectionMode.Image, modelId: 'foreign' },
      { mode: MediaSelectionMode.Image, modelId: WORKBOT_IMAGE_MODEL_ID, imagePreference: MediaPreferenceMode.Off }]) {
      expect((await runWorkBotChatMedia({ ...deps, selection })).isError).toBe(true);
    }
    const args = deps.request.args;
    for (const patch of [{ narration: 'Read this' }, { images: ['secret'] }, { imageOperation: 'edit' }, { providerOptions: { url: 'https://example.test' } },
      { prompt: '' }, { prompt: 'a'.repeat(1201) }, { model: 'foreign' }, { n: 2 }, { audio: true }]) {
      deps.request.args = { ...args, ...patch };
      expect((await runWorkBotChatMedia(deps)).isError).toBe(true);
    }
    expect(request).not.toHaveBeenCalled();
  });
  test('stopping the turn cancels the accepted job even after that turn disappears', async () => {
    const { deps, request, job, turn } = await fixture(true);
    request.mockResolvedValueOnce(Response.json({ job: { ...job, status: MediaStatus.Running } }))
      .mockResolvedValueOnce(Response.json({ job: { ...job, status: MediaStatus.Cancelled } }));
    deps.onJob = () => turn.abort();
    const response = await runWorkBotChatMedia(deps);
    expect(response.details?.status).toBe(MediaTaskStatus.Cancelled);
    expect(request.mock.calls.map(([op]) => op)).toEqual([Ipc.Create, Ipc.Cancel]);
    expect(request.mock.calls[1][1]).toBe(job.id);
    expect(request.mock.calls[1][2]?.aborted).toBe(false);
    expect(await readdir(deps.cwd)).toEqual([]);
  });
  test('revocation drops a late file and cannot affect the new account', async () => {
    const { deps, request, job } = await fixture();
    request.mockResolvedValueOnce(Response.json({ job })).mockImplementationOnce(async () => {
      deps.session.current = () => false;
      return data();
    });
    expect((await runWorkBotChatMedia(deps)).isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(await readdir(deps.cwd)).toEqual([]);
  });
  test('a mismatched file never becomes a saved result', async () => {
    const { deps, request, job } = await fixture();
    request.mockResolvedValueOnce(Response.json({ job })).mockResolvedValueOnce(data(true));
    expect((await runWorkBotChatMedia(deps)).details?.deliveryStatus).toBe(MediaDeliveryStatus.Failed);
    expect(await readdir(deps.cwd)).toEqual([]);
  });
});
