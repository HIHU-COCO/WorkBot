import { CheckIcon, DocumentDuplicateIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Api, type State } from '../contract.ts';

export const en = localStorage.getItem('wb-language') === 'en';
export const t = (zh: string, english: string) => (en ? english : zh);
export const date = (time: number) =>
  new Date(time).toLocaleDateString(t('zh-CN', 'en-GB'), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
export const isPages = import.meta.env.MODE === 'pages';
export const project = 'https://github.com/HIHU-COCO/WorkBot';
const revision = import.meta.env.VITE_WORKBOT_WINDOWS_REVISION;
export const windowsInstaller =
  isPages && revision && /^[0-9a-f]{40}$/.test(revision)
    ? `${project}/releases/download/win-${revision}/WorkBot-Setup-x64.exe`
    : null;
export const root = import.meta.env.BASE_URL;
export const routes = {
  home: root,
  demo: root + '#demo',
  cases: root + '#cases',
  downloads: '/download-list',
  log: '/changelog',
  docs: root + (isPages ? 'docs/' : 'docs'),
  portal: '/portal',
  drafts: '/portal/drafts',
  plan: '/portal/pricing',
  settings: '/portal/settings',
  admin: '/admin',
} as const;
export const labels = {
  demo: t('产品体验', 'Explore'),
  cases: t('使用案例', 'Use cases'),
  downloads: t('下载中心', 'Downloads'),
  docs: t('帮助文档', 'Guides'),
  log: t('更新日志', 'Changelog'),
  portal: t('用户中心', 'Account'),
  drafts: t('我的任务', 'My tasks'),
  plan: t('套餐与积分', 'Plan & credits'),
  settings: t('账户设置', 'Settings'),
  admin: t('管理后台', 'Administration'),
  home: t('首页', 'Home'),
  login: t('登录', 'Sign in'),
  register: t('注册', 'Sign up'),
};
export const path = isPages
  ? location.pathname.replace(/index\.html$/, '')
  : location.pathname.replace(/\/$/, '') || '/';
export const pendingKey = 'wb-pending';
export type PageProps = { state: State; reload: () => Promise<void> };
const errors: Record<string, string> = {
  invalid: t(
    '请检查填写内容，密码需为 10 到 128 个字符。',
    'Check your entries. Passwords need 10–128 characters.',
  ),
  credentials: t('邮箱或密码有误，请重新输入。', 'Incorrect email or password. Try again.'),
  duplicate: t('此邮箱已注册，请登录。', 'This email is already registered. Sign in instead.'),
  busy: t('请求较多，请稍后重试。', 'Too many requests. Try again shortly.'),
  full: t(
    '任务空间已满，请删除旧任务或升级套餐。',
    'Task storage is full. Remove an old task or upgrade.',
  ),
  unauthorized: t('登录已过期，请重新登录。', 'Your session expired. Please sign in.'),
  badCode: t('兑换码无效或已使用。', 'This code is invalid or has already been used.'),
  used: t('每个账户只能领取一次试用。', 'The trial can be used only once.'),
  forbidden: t('当前账户没有管理权限。', 'Administrator privileges are required.'),
  insufficient: t('积分不足，请先兑换积分。', 'You need more credits. Please redeem a code.'),
  noModel: t('本站尚未配置在线模型。', 'Online model access is not configured.'),
  modelError: t(
    '模型未返回有效结果，已退回积分。',
    'The model did not return a result. Your credit was refunded.',
  ),
  service: t('暂时无法连接服务，请稍后重试。', 'Service unavailable. Try again shortly.'),
};
export async function api<T = unknown>(url: string, body?: object): Promise<T> {
  const response = await fetch(
    url,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-WorkBot': '1' },
          body: JSON.stringify(body),
        }
      : {},
  ).catch(() => null);
  if (!response) throw Error(errors.service);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    if (data?.error === 'unauthorized' && path !== routes.home) location.replace(routes.portal);
    throw Error(errors[data?.error] || errors.service);
  }
  return data;
}
export function usePanel(key: string, length: number) {
  const [index, set] = useState(() => {
    const n = Number(new URLSearchParams(location.search).get(key));
    return Number.isInteger(n) && n >= 0 && n < length ? n : 0;
  });
  return [
    index,
    (n: number) => {
      const url = new URL(location.href);
      if (n) url.searchParams.set(key, String(n));
      else url.searchParams.delete(key);
      history.replaceState(null, '', url);
      set(n);
    },
  ] as const;
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  async function run(fn: () => Promise<void>, message = '') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    run,
    busy,
    reset: () => {
      setError('');
      setNotice('');
    },
    feedback: error ? (
      <p role="alert" className="error" tabIndex={-1} ref={node => node?.focus()}>
        {error}
      </p>
    ) : notice ? (
      <p role="status" className="notice">
        {notice}
      </p>
    ) : null,
  };
}
export function Brand() {
  return (
    <a href={root} translate="no" className="brand">
      <img width="38" height="38" src={root + 'mark.svg'} alt="" />
      WorkBot
    </a>
  );
}
export function Copy({ text }: { text: string }) {
  const [done, set] = useState('');
  return (
    <button
      type="button"
      className="button soft"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set(t('已复制', 'Copied'));
        } catch {
          set(t('请手动复制', 'Copy manually'));
        }
        setTimeout(() => set(''), 2000);
      }}
    >
      {done ? <CheckIcon /> : <DocumentDuplicateIcon />}
      {done || t('复制', 'Copy')}
    </button>
  );
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="dialog-title">
      <div className="row spread">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon" aria-label={t('关闭', 'Close')} onClick={close}>
          <XMarkIcon />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export const getState = () => api<State>(Api.state);
