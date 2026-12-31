// @vitest-environment happy-dom
import { type MediaPreference, type MediaPreferences, MediaType, resolveMediaPreferences } from '@shared/media/defaultPolicy';
import {
  MediaKind, MediaRatio, MediaStatus, WORKBOT_IMAGE_MODEL_ID, WORKBOT_VIDEO_MODEL_ID, type WorkBotMediaApi, WorkBotMediaError, type WorkBotMediaJob,
} from '@shared/workbotMedia';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18nService } from '../../../services/i18n';
import { store } from '../../../store';
import { setLoggedIn, setLoggedOut } from '../../../store/slices/authSlice';
import { setMediaSelection } from '../../../store/slices/coworkSlice';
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
const onDone = vi.fn();
const setPreference = vi.fn();
const draftKey = '__home__';
const ownerAccountKey = 'user:workbot-1234567890abcdef1234-2';
const image: WorkBotMediaJob = {
  id: '68eecb85-01ca-4ac1-8722-73835ee79a45', kind: MediaKind.Image, ratio: MediaRatio.Square,
  prompt: '晨光', status: MediaStatus.Queued, createdAt: 1720000000000,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electron', { workbotMedia: { list, create, cancel, preview, save }, media: { setPreference } });
  i18nService.setLanguage('zh', { persist: false });
  jobs = [];
  list.mockImplementation(async () => ({ ok: true as const, jobs, images: true, videos: true }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  store.dispatch(setLoggedOut());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  i18nService.setLanguage('zh', { persist: false });
});

async function show() {
  await act(async () => root.render(createElement(WorkBotMediaStudio, { onClose })));
}

function button(text: string) {
  const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent === text);
  if (!button) throw new Error('Missing button ' + text);
  return button;
}

function openMenu() {
  const menuItem = { open: true, side: PromptSubmenuSide.Right, onOpenChange: vi.fn() };
  store.dispatch(setLoggedIn({
    user: { yid: 'test', userId: 'workbot-1234567890abcdef1234-2', nickname: 'Test', avatarUrl: null },
    ownerAccountKey,
    quota: null,
  }));
  let preferences: MediaPreferences = { schemaVersion: 1, revision: 0, image: { mode: 'inherit' }, video: { mode: 'inherit' } };
  store.dispatch(setMediaSelection({ draftKey, selection: resolveMediaPreferences(preferences) }));
  setPreference.mockImplementation(async (owner: string, type: MediaType, preference: MediaPreference) => {
    preferences = { ...preferences, [type]: preference, revision: preferences.revision + 1 };
    return { success: true, state: { ownerAccountKey: owner, preferences, selection: resolveMediaPreferences(preferences) } };
  });
  act(() => root.render(createElement(Provider, {
    store, children: createElement(WorkBotMediaMenu, { menuItem, draftKey, onDone }),
  })));
}

function checked() {
  return host.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent;
}

test('image and video tabs set independent model preferences without starting a task or showing a second prompt', async () => {
  openMenu();
  expect(checked()).toBe('系统默认FLUX.2 Klein 4B');
  expect(document.querySelector('textarea, [role="dialog"]')).toBeNull();
  await act(async () => button('FLUX.2 Klein 4B').click());
  expect(setPreference).toHaveBeenCalledWith(ownerAccountKey, MediaType.Image,
    { mode: 'selected', modelId: WORKBOT_IMAGE_MODEL_ID, modelName: 'FLUX.2 Klein 4B' });
  expect(checked()).toBe('FLUX.2 Klein 4B');
  act(() => button('视频').click());
  expect(checked()).toBe('系统默认Wan 2.1');
  await act(async () => button('Wan 2.1').click());
  expect(setPreference).toHaveBeenCalledWith(ownerAccountKey, MediaType.Video,
    { mode: 'selected', modelId: WORKBOT_VIDEO_MODEL_ID, modelName: 'Wan 2.1' });
  expect(checked()).toBe('Wan 2.1');
  await act(async () => button('不生成视频').click());
  expect(checked()).toBe('不生成视频');
  act(() => button('图片').click());
  expect(checked()).toBe('FLUX.2 Klein 4B');
  await act(async () => button('系统默认FLUX.2 Klein 4B').click());
  expect(checked()).toBe('系统默认FLUX.2 Klein 4B');
  expect(store.getState().cowork.mediaSelection[draftKey]).toMatchObject({ imagePreference: 'inherit', videoPreference: 'off' });
  expect(onDone).toHaveBeenCalledTimes(4);
  expect(list).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

test('keyboard switches tabs and a failed preference leaves the menu and current choice intact', async () => {
  i18nService.setLanguage('en', { persist: false });
  openMenu();
  setPreference.mockResolvedValueOnce({ success: false });
  act(() => {
    button('Image').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  });
  expect(button('Video').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('Wan 2.1').click());
  expect(checked()).toBe('System defaultWan 2.1');
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(i18nService.t('mediaPreferencesUnavailable'));
  expect(onDone).not.toHaveBeenCalled();
});

test('closing history never cancels work and reopening resumes progress, preview and saving', async () => {
  vi.useFakeTimers();
  jobs = [image];
  preview.mockResolvedValue({ ok: true, dataUrl: 'data:image/png;base64,AQID' });
  save.mockResolvedValue({ ok: true });
  await show();
  expect(document.activeElement?.getAttribute('aria-label')).toBe(i18nService.t('close'));
  expect(document.querySelector('textarea, form')).toBeNull();
  expect(document.body.textContent).toContain('排队中');
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(onClose).toHaveBeenCalledOnce();
  act(() => root.render(null));
  expect(cancel).not.toHaveBeenCalled();
  const calls = list.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
  expect(list).toHaveBeenCalledTimes(calls);
  jobs = [{ ...image, status: MediaStatus.Running, progress: 61 }];
  await show();
  expect(document.querySelector('progress')?.value).toBe(61);
  jobs = [{ ...image, status: MediaStatus.Succeeded }];
  await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
  expect(preview).toHaveBeenCalledWith(image.id);
  expect(document.querySelector('img')?.alt).toBe('晨光');
  await act(async () => button('保存').click());
  expect(save).toHaveBeenCalledWith(image.id);
  expect(document.body.textContent).toContain('已保存');
  expect(create).not.toHaveBeenCalled();
});

test('history retries unavailable services and allows cancelling only the selected task', async () => {
  list.mockResolvedValueOnce({ ok: false, error: WorkBotMediaError.Unavailable });
  await show();
  expect(document.body.textContent).toContain('暂时无法连接');
  jobs = [image];
  await act(async () => button(i18nService.t('retry')).click());
  cancel.mockImplementation(async () => {
    jobs = [{ ...image, status: MediaStatus.Cancelled }];
    return { ok: true as const, job: jobs[0] };
  });
  await act(async () => button('取消任务').click());
  expect(cancel).toHaveBeenCalledWith(image.id);
  expect(document.body.textContent).toContain('已取消');
});

test('an unexpected preview type is never rendered', async () => {
  preview.mockResolvedValue({ ok: true, dataUrl: 'https://invalid.example/secret-image.png' });
  jobs = [{ ...image, status: MediaStatus.Succeeded }];
  await show();
  expect(document.querySelector('img')).toBeNull();
  expect(document.body.textContent).toContain('暂时无法预览');
});

test('choosing a past video shows it and ignores a late preview for another job', async () => {
  const recent = { ...image, status: MediaStatus.Succeeded };
  const older = { ...recent, kind: MediaKind.Video, id: '0153f56f-aa6c-4e20-bcdf-6d021659aaa7', ratio: MediaRatio.Portrait, prompt: '海上日出' };
  jobs = [recent, older];
  let finish!: (result: Awaited<ReturnType<WorkBotMediaApi['preview']>>) => void;
  preview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ok: true, dataUrl: 'data:video/mp4;base64,AQID' });
  save.mockResolvedValue({ ok: false, error: WorkBotMediaError.Cancelled });
  await show();
  const previous = document.querySelector<HTMLSpanElement>('span[title="海上日出"]')!;
  await act(async () => previous.click());
  await act(async () => finish({ ok: true, dataUrl: 'data:video/mp4;base64,BAUG' }));
  expect(document.querySelector('video')?.getAttribute('src')).toBe('data:video/mp4;base64,AQID');
  expect(document.querySelector('video')?.getAttribute('aria-label')).toBe(older.prompt);
  await act(async () => button('保存').click());
  expect(save).toHaveBeenCalledWith(older.id);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).not.toContain('已保存');
});
