import './auth.css';

import {
  ArrowPathIcon,
  EyeIcon,
  EyeSlashIcon,
  PlayCircleIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline';
import { useState } from 'react';

import { Api } from '../contract.ts';
import { LoginShowcase } from './loginShowcase';
import { api, labels, type PageProps, pendingKey, routes, t, useAction, usePanel } from './shared';

export function Auth({ reload }: Pick<PageProps, 'reload'>) {
  const [mode, setMode] = usePanel('signup', 2);
  const register = mode === 1;
  const [visible, setVisible] = useState(false);
  const { busy, run, feedback, reset } = useAction();
  const pending = sessionStorage.getItem(pendingKey);

  return (
    <div className="login-layout">
      <section className="login-card" aria-labelledby="login-title">
        <h1 id="login-title">{t('欢迎使用 WorkBot', 'Welcome to WorkBot')}</h1>
        <div className="login-modes" role="group" aria-label={t('账号操作', 'Account action')}>
          {[false, true].map(signup => (
            <button
              key={String(signup)}
              aria-pressed={register === signup}
              disabled={busy}
              onClick={() => {
                if (register === signup) return;
                reset();
                setVisible(false);
                setMode(Number(signup));
              }}
            >
              {signup ? t('免费注册', 'Sign up free') : t('邮箱登录', 'Sign in')}
            </button>
          ))}
        </div>
        {pending && (
          <p className="login-pending">
            {t('任务已暂存，登录后即可保存。', 'Your task is ready to save after sign-in.')}
          </p>
        )}
        <form
          aria-busy={busy}
          onInput={() => {
            if (feedback) reset();
          }}
          onSubmit={event => {
            event.preventDefault();
            const body = Object.fromEntries(new FormData(event.currentTarget));
            run(async () => {
              await api(register ? Api.register : Api.login, body);
              await reload();
              const url = new URL(location.href);
              url.searchParams.delete('signup');
              url.searchParams.delete('case');
              history.replaceState(null, '', url);
            });
          }}
        >
          {register && (
            <label>
              {t('昵称', 'Display name')}
              <input
                required
                name="name"
                disabled={busy}
                spellCheck={false}
                autoComplete="nickname"
                maxLength={36}
                placeholder={t('输入昵称…', 'Your name…')}
              />
            </label>
          )}
          <label>
            {t('邮箱', 'Email')}
            <input
              name="email"
              type="email"
              disabled={busy}
              spellCheck={false}
              autoCapitalize="none"
              maxLength={254}
              autoComplete="username"
              placeholder={t('请输入邮箱地址…', 'you@example.com')}
              required
            />
          </label>
          <div className="login-password">
            <label>
              {t('密码', 'Password')}
              <input
                key={String(register)}
                type={visible ? 'text' : 'password'}
                name="password"
                required
                disabled={busy}
                spellCheck={false}
                autoCapitalize="none"
                minLength={10}
                maxLength={128}
                autoComplete={register ? 'new-password' : 'current-password'}
                placeholder={
                  register
                    ? t('至少 10 个字符', 'At least 10 characters')
                    : t('请输入密码…', 'Enter your password…')
                }
              />
            </label>
            <button
              className="icon"
              type="button"
              disabled={busy}
              aria-label={visible ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeSlashIcon /> : <EyeIcon />}
            </button>
          </div>
          <p className="login-note">
            <ShieldCheckIcon />
            {t(
              '网站账号独立于桌面端，请设置专用密码。',
              'Your web account is separate from the desktop app. Use a unique password.',
            )}
          </p>
          {feedback}
          <button className="button login-submit" disabled={busy}>
            {busy && <ArrowPathIcon className="login-spinner" />}
            {busy ? t('处理中…', 'Working…') : register ? labels.register : labels.login}
          </button>
        </form>
        <div className="login-divider">{t('免登录体验', 'Explore without an account')}</div>
        <a className="button outline" href={routes.demo}>
          <PlayCircleIcon />
          {t('体验 WorkBot', 'Try WorkBot')}
        </a>
      </section>
      <LoginShowcase />
    </div>
  );
}
