// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider, useSelector } from 'react-redux';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { authService } from '../../services/auth';
import { browserLoginSession } from '../../services/browserLoginSession';
import { i18nService } from '../../services/i18n';
import { type RootState, store } from '../../store';
import { setLoggedIn, setLoggedOut } from '../../store/slices/authSlice';
import LoginButton from '../LoginButton';
import FirstRunLoginIntroduction from './FirstRunLoginIntroduction';
import WorkBotLoginHost from './WorkBotLoginHost';

vi.mock('../../services/logReporter', async importOriginal => ({
  ...await importOriginal<typeof import('../../services/logReporter')>(),
  reportYdAnalyzer: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
let onRequest: (() => void) | undefined;
const browserLogin = vi.fn(async () => ({ success: true, redirectUrl: 'https://example.com/login' }));
const fetchLoginUrl = vi.fn(async () => ({ ok: true, data: { data: { value: 'https://example.com/login' } } }));
const requestWorkBotLogin = vi.fn(async () => { onRequest?.(); return Boolean(onRequest); });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electron', {
    enterprise: { getConfig: vi.fn(async () => ({ success: true, config: null })) },
    api: { fetch: fetchLoginUrl },
    auth: {
      login: browserLogin,
      requestWorkBotLogin,
      onWorkBotLoginRequested(handler: () => void) {
        onRequest = handler;
        return () => { onRequest = undefined; };
      },
    },
  });
  store.dispatch(setLoggedOut());
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  i18nService.setLanguage('zh', { persist: false });
  vi.spyOn(authService, 'workBotOrigin').mockResolvedValue('https://accounts.example.com');
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  authService.destroy();
  browserLoginSession.clear();
  store.dispatch(setLoggedOut());
  i18nService.setLanguage('zh', { persist: false });
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function LoginShell() {
  const signedIn = useSelector((state: RootState) => state.auth.isLoggedIn);
  return createElement(Fragment, null,
    createElement(LoginButton, { loggedOutVariant: 'sidebarPromo' }),
    !signedIn && createElement(WorkBotLoginHost));
}

async function openSidebarLogin() {
  await act(async () => root.render(createElement(Provider, {
    store, children: createElement(LoginShell),
  })));
  await act(async () => host.querySelector('button')!.click());
}

test('sidebar offers email first, allows dismissal and closes after sign-in', async () => {
  await openSidebarLogin();
  expect(document.querySelector('.wb-modes [aria-pressed="true"]')?.textContent).toBe('邮箱登录');
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(document.querySelector('input[type="password"]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道|其他方式/);
  expect(fetchLoginUrl).not.toHaveBeenCalled();
  expect(browserLogin).not.toHaveBeenCalled();
  expect(browserLoginSession.getSnapshot()).toBeNull();
  const email = document.querySelector('input[type="email"]');
  await act(async () => { await authService.login(); });
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(document.querySelector('input[type="email"]')).toBe(email);
  await act(async () => document.querySelector<HTMLButtonElement>('.login-first-run-text')!.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => host.querySelector('button')!.click());
  act(() => {
    store.dispatch(setLoggedIn({
      ownerAccountKey: 'workbot', user: { yid: '1', nickname: 'Test', avatarUrl: null }, quota: null,
    }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(browserLogin).not.toHaveBeenCalled();
  requestWorkBotLogin.mockClear();
  await expect(authService.login()).resolves.toMatchObject({ success: false });
  expect(requestWorkBotLogin).not.toHaveBeenCalled();
});

test('an unavailable account bridge can be retried without switching providers', async () => {
  vi.mocked(authService.workBotOrigin).mockRejectedValueOnce(new Error('IPC unavailable'));
  await openSidebarLogin();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(i18nService.t('wbUnavailable'));
  expect(document.querySelector('input')).toBeNull();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道/);
  await act(async () => document.querySelector<HTMLButtonElement>('.login-first-run-primary')!.click());
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(browserLogin).not.toHaveBeenCalled();
});

test.each(['zh', 'en'] as const)('unconfigured %s login retries without any external authorization', async language => {
  i18nService.setLanguage(language, { persist: false });
  vi.mocked(authService.workBotOrigin).mockResolvedValueOnce(null);
  await openSidebarLogin();
  expect(document.querySelector('input')).toBeNull();
  expect(document.body.textContent).toContain(i18nService.t('wbNoEndpoint'));
  expect(document.body.textContent).not.toMatch(/LobsterAI|有道|Youdao/);
  const retry = document.querySelector<HTMLButtonElement>('.login-first-run-primary')!;
  expect(retry.textContent).toBe(i18nService.t('retry'));
  await act(async () => retry.click());
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(fetchLoginUrl).not.toHaveBeenCalled();
  expect(browserLogin).not.toHaveBeenCalled();
});

test('managed sidebar retains enterprise browser sign-in', async () => {
  vi.mocked(window.electron.enterprise.getConfig).mockResolvedValue({
    success: true, config: { name: 'Managed', version: '1' },
  });
  await openSidebarLogin();
  expect(authService.workBotOrigin).not.toHaveBeenCalled();
  expect(browserLogin).toHaveBeenCalledOnce();
  expect(requestWorkBotLogin).not.toHaveBeenCalled();
});

test('required sign-in still has no guest or dismiss action', async () => {
  const onDismiss = vi.fn();
  await act(async () => root.render(createElement(FirstRunLoginIntroduction, { forced: true, onDismiss })));
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道|其他方式/);
  expect(document.querySelector('.login-first-run-text')).toBeNull();
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(onDismiss).not.toHaveBeenCalled();
  expect(browserLogin).not.toHaveBeenCalled();
});
