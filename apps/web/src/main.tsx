import './style.css';

import {
  ArrowDownTrayIcon,
  ArrowTopRightOnSquareIcon,
  Bars3Icon,
  CodeBracketIcon,
  GlobeAltIcon,
  UserCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { type State } from '../contract.ts';
import { Home } from './home';
import { Brand, en, getState, isPages, labels, path, project,routes, t } from './shared';

const Portal = isPages ? null : lazy(() => import('./portal'));
const Resources = lazy(() => import('./resources'));
const nav = isPages
  ? (['demo', 'cases', 'docs'] as const)
  : (['demo', 'cases', 'downloads', 'docs', 'log'] as const);
const portal = path.startsWith(routes.portal) || path === routes.admin;
const loading = (
  <p className="center wait" role="status">
    {t('正在加载…', 'Loading…')}
  </p>
);
const section = Object.keys(routes).find(k => routes[k as keyof typeof routes] === path) as
  keyof typeof labels | undefined;
document.documentElement.lang = t('zh-CN', 'en');
document.title =
  path === routes.home
    ? t('WorkBot · 你的 AI 办公搭档', 'WorkBot · Your AI work companion')
    : (section ? labels[section] : '404') + ' · WorkBot';
function App() {
  const [open, toggle] = useState(false);
  const [state, set] = useState<State | null>(
    isPages ? { user: null, releases: [], model: '' } : null,
  );
  const [failed, error] = useState(false);
  async function reload() {
    if (!isPages) set(await getState());
    error(false);
  }
  useEffect(() => {
    if (isPages) return;
    reload().catch(() => error(true));
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false);
    };
    window.addEventListener('pageshow', restore);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('keydown', escape);
    };
  }, []);
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  const props = { state: state || { user: null, releases: [], model: '' }, reload };
  return (
    <>
      <a className="skip" href="#main">
        {t('跳至正文', 'Skip to content')}
      </a>
      <header className="top">
        <div className="wrap bar">
          <Brand />
          <nav aria-label={t('网站导航', 'Navigation')} className={open ? 'open' : ''} id="links">
            {nav.map(k => (
              <a
                key={k}
                href={routes[k]}
                aria-current={path === routes[k] ? 'page' : undefined}
                onClick={() => toggle(false)}
              >
                {labels[k]}
              </a>
            ))}
          </nav>
          <div className="row nav-right">
            <button
              className="lang"
              aria-label={t('切换至英文', 'Switch to Chinese')}
              onClick={() => {
                localStorage.setItem('wb-language', t('en', 'zh'));
                location.reload();
              }}
            >
              <GlobeAltIcon />
              {en ? '中文' : 'EN'}
            </button>
            {isPages ? (
              <a className="user" href={project}>
                <CodeBracketIcon />
                <span translate="no">GitHub</span>
              </a>
            ) : (
              <a className="user" href={routes.portal}>
                <UserCircleIcon />
                <span>{state?.user?.name || labels.portal}</span>
              </a>
            )}
            <button
              className="mobile-menu icon"
              aria-controls="links"
              aria-label={t('导航菜单', 'Menu')}
              aria-expanded={open}
              onClick={() => toggle(!open)}
            >
              {open ? <XMarkIcon /> : <Bars3Icon />}
            </button>
          </div>
        </div>
      </header>
      {failed && (
        <div className="center error" role="alert">
          {t('无法获取账户和版本数据。', 'Account and version data unavailable.')}{' '}
          <button className="link" onClick={() => location.reload()}>
            {t('重试', 'Retry')}
          </button>
        </div>
      )}
      <main id="main">
        <Suspense fallback={loading}>
          {path === routes.home ? (
            <Home {...props} />
          ) : !state ? (
            failed ? null : (
              loading
            )
          ) : Portal && portal ? (
            <Portal {...props} />
          ) : (
            <Resources {...props} />
          )}
        </Suspense>
      </main>
      <footer>
        <div className="wrap row spread">
          <Brand />
          <span>© {new Date().getFullYear()} WorkBot</span>
          <a href={routes.docs}>{labels.docs}</a>
          {isPages ? (
            <a className="row" href={project + '/issues'}>
              {t('问题反馈', 'Report an issue')}
              <ArrowTopRightOnSquareIcon />
            </a>
          ) : (
            <a href={routes.downloads} className="row">
              <ArrowDownTrayIcon />
              {labels.downloads}
            </a>
          )}
        </div>
      </footer>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
