// @vitest-environment happy-dom
import {
  MediaKind, MediaRatio, MediaStatus, type WorkBotMediaApi, WorkBotMediaError, type WorkBotMediaJob,
} from '@shared/workbotMedia';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18nService } from '../../../services/i18n';
import { PromptSubmenuSide } from '../../common/promptSubmenu';
import WorkBotMediaMenu from './WorkBotMediaMenu';
import WorkBotMediaStudio from './WorkBotMediaStudio';

let root: Root;
let host: HTMLElement;
let jobs: WorkBotMediaJob[];
const list = vi.fn<WorkBotMediaApi['list']>();
const create = vi.fn<WorkBotMediaApi['create']>();
const cancel = vi.fn<WorkBotMediaApi['cancel']>();
const preview = vi.fn<WorkBotMediaApi['preview']>();
const save = vi.fn<WorkBotMediaApi['save']>();
const onClose = vi.fn();
const image: WorkBotMediaJob = {
  id: '68eecb85-01ca-4ac1-8722-73835ee79a45', kind: MediaKind.Image, ratio: MediaRatio.Square,
  prompt: '晨光', status: MediaStatus.Queued, createdAt: 1720000000000,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electron', { workbotMedia: { list, create, cancel, preview, save } });
  i18nService.setLanguage('zh', { persist: false });
  jobs = [];
  list.mockImplementation(async () => ({ ok: true as const, jobs, images: true, videos: true }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  i18nService.setLanguage('zh', { persist: false });
});

async function show(kind: MediaKind = MediaKind.Image) {
  await act(async () => root.render(createElement(WorkBotMediaStudio, { kind, onClose })));
}

function button(text: string) {
  const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent === text);
  if (!button) throw new Error('Missing button ' + text);
  return button;
}

function type(prompt: string) {
  const input = document.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, prompt);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('menu selects a kind without creating a job, and the companion opens only the main window', () => {
  const menuItem = { open: true, side: PromptSubmenuSide.Right, onOpenChange: vi.fn() };
  const onSelect = vi.fn();
  const onOpenMain = vi.fn();
  act(() => root.render(createElement(WorkBotMediaMenu, { menuItem, onSelect })));
  act(() => button('图片生成').click());
  expect(onSelect).toHaveBeenCalledWith(MediaKind.Image);
  act(() => button('视频生成').click());
  expect(onSelect).toHaveBeenCalledWith(MediaKind.Video);
  act(() => root.render(createElement(WorkBotMediaMenu, { menuItem, onSelect, onOpenMain })));
  expect(host.querySelector('[role="menu"]')).toBeNull();
  act(() => host.querySelector('button')!.click());
  expect(onOpenMain).toHaveBeenCalledOnce();
  expect(create).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

test('Ctrl+Enter submits a trimmed prompt once, and reopening resumes progress, preview and saving', async () => {
  vi.useFakeTimers();
  create.mockImplementation(async () => {
    jobs = [image];
    return { ok: true as const, job: image };
  });
  preview.mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,AQID' });
  save.mockResolvedValue({ ok: true });
  await show();
  const input = document.querySelector('textarea')!;
  expect(document.activeElement).toBe(input);
  expect(button('生成图片').disabled).toBe(true);
  type('  晨光  ');
  await act(async () => {
    for (let i = 0; i < 2; i++) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  });
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith({ kind: MediaKind.Image, ratio: MediaRatio.Square, prompt: '晨光', requestId: expect.any(String) });
  expect(document.body.textContent).toContain('排队中');
  expect(button('生成图片').disabled).toBe(true);
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(onClose).toHaveBeenCalledOnce();
  act(() => root.render(null));
  expect(cancel).not.toHaveBeenCalled();
  const calls = list.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
  expect(list).toHaveBeenCalledTimes(calls);
  jobs = [{ ...image, status: MediaStatus.Running, progress: 61 }];
  await show();
  expect(document.querySelector('progress')?.value).toBe(61);
  expect(document.querySelector('textarea')?.value).toBe('晨光');
  jobs = [{ ...image, status: MediaStatus.Succeeded }];
  await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
  expect(preview).toHaveBeenCalledWith(image.id);
  expect(document.querySelector('img')?.alt).toBe('晨光');
  await act(async () => button('保存').click());
  expect(save).toHaveBeenCalledWith(image.id);
  expect(document.body.textContent).toContain('已保存');
});

test('counts the same 1200 Unicode code points as the workstation without splitting surrogate pairs', async () => {
  await show();
  const prompt = '🌅'.repeat(1200);
  type(prompt + 'x');
  expect(document.querySelector('textarea')?.value).toBe(prompt);
  expect(document.body.textContent).toContain('1200 / 1200');
});

test('video excludes square and image history, and retries uncertain submissions with one request ID', async () => {
  i18nService.setLanguage('en', { persist: false });
  jobs = [image];
  const video = { ...image, id: '2e010d23-d61f-4113-8ed4-6c262374e0b1', kind: MediaKind.Video, prompt: 'Waves', ratio: MediaRatio.Portrait };
  create.mockRejectedValueOnce(new Error('IPC closed')).mockImplementation(async () => {
    jobs = [video, image];
    return { ok: true as const, job: video };
  });
  cancel.mockImplementation(async () => {
    jobs = [{ ...video, status: MediaStatus.Cancelled }, image];
    return { ok: true as const, job: jobs[0] };
  });
  await show(MediaKind.Video);
  expect(document.body.textContent).not.toContain('Square');
  expect(document.body.textContent).not.toContain('晨光');
  expect(button('Landscape').getAttribute('aria-pressed')).toBe('true');
  type('Waves');
  act(() => button('Portrait').click());
  await act(async () => button('Generate video').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Cannot reach');
  await act(async () => button('Generate video').click());
  expect(create.mock.calls[0][0]).toEqual(create.mock.calls[1][0]);
  expect(create.mock.calls[1][0]).toMatchObject({ prompt: 'Waves', kind: MediaKind.Video, ratio: MediaRatio.Portrait });
  await act(async () => button('Cancel task').click());
  expect(cancel).toHaveBeenCalledWith(video.id);
  expect(document.body.textContent).toContain('Cancelled');
});

test('disabled service can be rechecked and an unexpected preview type is never rendered', async () => {
  list.mockResolvedValueOnce({ ok: false, error: WorkBotMediaError.Unavailable })
    .mockResolvedValueOnce({ ok: true, images: false, videos: true, jobs: [] });
  await show();
  type('晨光');
  expect(button('生成图片').disabled).toBe(true);
  await act(async () => button(i18nService.t('retry')).click());
  expect(document.body.textContent).toContain('未启用图片生成');
  expect(button('生成图片').disabled).toBe(true);
  preview.mockResolvedValue({ ok: true, dataUrl: 'https://invalid.example/secret-image.png' });
  jobs = [{ ...image, status: MediaStatus.Succeeded }];
  await act(async () => button(i18nService.t('retry')).click());
  expect(document.querySelector('img')).toBeNull();
  expect(document.body.textContent).toContain('暂时无法预览');
  expect(button('生成图片').disabled).toBe(false);
});

test('choosing a past video restores its ratio and ignores a late preview for another job', async () => {
  const recent = { ...image, kind: MediaKind.Video, ratio: MediaRatio.Landscape, status: MediaStatus.Succeeded };
  const older = { ...recent, id: '0153f56f-aa6c-4e20-bcdf-6d021659aaa7', ratio: MediaRatio.Portrait, prompt: '海上日出' };
  jobs = [recent, older];
  let finish!: (result: Awaited<ReturnType<WorkBotMediaApi['preview']>>) => void;
  preview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ok: true, dataUrl: 'data:video/mp4;base64,AQID' });
  save.mockResolvedValue({ ok: false, error: WorkBotMediaError.Cancelled });
  await show(MediaKind.Video);
  const previous = document.querySelector<HTMLSpanElement>('span[title="海上日出"]')!;
  await act(async () => previous.click());
  await act(async () => finish({ ok: true, dataUrl: 'data:video/mp4;base64,BAUG' }));
  expect(document.querySelector('video')?.getAttribute('src')).toBe('data:video/mp4;base64,AQID');
  expect(document.querySelector('textarea')?.value).toBe(older.prompt);
  expect(button('竖向').getAttribute('aria-pressed')).toBe('true');
  await act(async () => button('保存').click());
  expect(save).toHaveBeenCalledWith(older.id);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).not.toContain('已保存');
});
