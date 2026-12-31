// @vitest-environment happy-dom
import { configureStore } from '@reduxjs/toolkit';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { authService } from '../../services/auth';
import { i18nService } from '../../services/i18n';
import auth, { setLoggedIn, setLoggedOut } from '../../store/slices/authSlice';
import LoginButton from '../LoginButton';
import FirstRunLoginIntroduction from './FirstRunLoginIntroduction';

vi.mock('../../services/auth', () => ({
  authService: { login: vi.fn(async () => ({ success: true })), workBotOrigin: vi.fn() },
}));
vi.mock('../../services/logReporter', async importOriginal => ({
  ...await importOriginal<typeof import('../../services/logReporter')>(),
  reportYdAnalyzer: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  i18nService.setLanguage('zh', { persist: false });
  vi.mocked(authService.workBotOrigin).mockResolvedValue('https://accounts.example.com');
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  i18nService.setLanguage('zh', { persist: false });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openSidebarLogin(managedLogin = false) {
  const store = configureStore({ reducer: { auth, enterpriseAccount: () => ({ context: null }) } });
  store.dispatch(setLoggedOut());
  await act(async () => root.render(createElement(Provider, {
    store, children: createElement(LoginButton, { loggedOutVariant: 'sidebarPromo', managedLogin }),
  })));
  await act(async () => host.querySelector('button')!.click());
  return store;
}

test('sidebar offers email first, allows dismissal and closes after sign-in', async () => {
  const store = await openSidebarLogin();
  expect(document.querySelector('.wb-modes [aria-pressed="true"]')?.textContent).toBe('邮箱登录');
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(document.querySelector('input[type="password"]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道|其他方式/);
  expect(authService.login).not.toHaveBeenCalled();
  await act(async () => document.querySelector<HTMLButtonElement>('.login-first-run-text')!.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => host.querySelector('button')!.click());
  act(() => {
    store.dispatch(setLoggedIn({
      ownerAccountKey: 'workbot', user: { yid: '1', nickname: 'Test', avatarUrl: null }, quota: null,
    }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(authService.login).not.toHaveBeenCalled();
});

test('an unavailable account bridge can be retried without switching providers', async () => {
  vi.mocked(authService.workBotOrigin).mockRejectedValueOnce(new Error('IPC unavailable'));
  await openSidebarLogin();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(i18nService.t('wbUnavailable'));
  expect(document.querySelector('input')).toBeNull();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道/);
  await act(async () => document.querySelector<HTMLButtonElement>('.login-first-run-primary')!.click());
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(authService.login).not.toHaveBeenCalled();
});

test.each(['zh', 'en'] as const)('unconfigured %s login only opens Youdao on explicit request', async language => {
  i18nService.setLanguage(language, { persist: false });
  vi.mocked(authService.workBotOrigin).mockResolvedValue(null);
  await openSidebarLogin();
  expect(document.querySelector('input')).toBeNull();
  expect(document.body.textContent).toContain(i18nService.t('wbNoEndpoint'));
  expect(authService.login).not.toHaveBeenCalled();
  const browser = document.querySelector<HTMLButtonElement>('.login-first-run-primary')!;
  expect(browser.textContent).toMatch(/(有道|Youdao) LobsterAI/);
  expect(browser.textContent).toMatch(/浏览器|browser/);
  await act(async () => browser.click());
  expect(authService.login).toHaveBeenCalledOnce();
});

test('managed sidebar retains enterprise browser sign-in', async () => {
  await openSidebarLogin(true);
  expect(authService.workBotOrigin).not.toHaveBeenCalled();
  expect(authService.login).toHaveBeenCalledOnce();
});

test('required sign-in still has no guest or dismiss action', async () => {
  const onDismiss = vi.fn();
  await act(async () => root.render(createElement(FirstRunLoginIntroduction, { forced: true, onDismiss })));
  expect(document.querySelector('input[type="email"]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/LobsterAI|有道|其他方式/);
  expect(document.querySelector('.login-first-run-text')).toBeNull();
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(onDismiss).not.toHaveBeenCalled();
  expect(authService.login).not.toHaveBeenCalled();
});
