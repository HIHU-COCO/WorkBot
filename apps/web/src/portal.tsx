import {
  ArrowRightOnRectangleIcon,
  BoltIcon,
  Cog6ToothIcon,
  CreditCardIcon,
  DocumentTextIcon,
  ShieldCheckIcon,
  TrashIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline';
import { type FormEvent, useEffect, useState } from 'react';

import {
  type Account,
  type Admin,
  Api,
  maxText,
  Platform,
  type State,
  trialCredits,
  trialDays,
  welcomeCredits,
} from '../contract.ts';
import bot from './bot.svg';
import {
  api,
  Copy,
  date,
  labels,
  Modal,
  type PageProps,
  path,
  pendingKey,
  routes,
  t,
  useAction,
} from './shared';

const fields = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
};
const password = t('密码', 'Password');
const msg = t('已保存更改。', 'Changes saved.');
const working = t('处理中…', 'Working…');
const credit = t('积分', 'Credits');
const expires = t('有效期至', 'Active until');
const basic = t('个人版', 'Personal');
const extended = 'WorkBot Pro';
const current = (u: Account) => u.until > Date.now();
const reason = {
  signup: t('注册赠送', 'Welcome gift'),
  trial: t('Pro 试用', 'Pro trial'),
  redeem: t('兑换码', 'Redemption'),
  model: t('在线模型调用', 'Online request'),
  refund: t('请求失败退回', 'Failed request refund'),
};
type Props = PageProps & { user: Account };
function NameInput({ value = '' }) {
  return (
    <label>
      {t('昵称', 'Display name')}
      <input
        required
        name="name"
        spellCheck={false}
        autoComplete="nickname"
        maxLength={36}
        defaultValue={value}
        placeholder={t('怎么称呼你？', 'Your name')}
      />
    </label>
  );
}
function Password({ fresh = false, name = 'password', label = password }) {
  return (
    <label>
      {label}
      <input
        type="password"
        name={name}
        minLength={10}
        maxLength={128}
        required
        autoComplete={fresh ? 'new-password' : 'current-password'}
        placeholder={t('至少 10 个字符', 'At least 10 characters')}
      />
    </label>
  );
}
function Auth({ reload }: PageProps) {
  const [register, toggle] = useState(false);
  const { busy, run, feedback, reset } = useAction();
  return (
    <div className="auth wrap">
      <img src={bot} width="680" height="520" alt="" />
      <div className="card auth-card">
        <h1>
          {register
            ? t('创建 WorkBot 账户', 'Create your account')
            : t('登录 WorkBot', 'Sign in to WorkBot')}
        </h1>
        <p>
          {sessionStorage.getItem(pendingKey)
            ? t('任务已暂存，登录后即可保存。', 'Your task is ready to save after sign-in.')
            : t('管理网站任务、套餐和积分。', 'Manage your web tasks, plan and credits.')}
        </p>
        <form
          key={String(register)}
          onSubmit={e => {
            const body = fields(e);
            run(async () => {
              await api(register ? Api.register : Api.login, body);
              await reload();
            });
          }}
        >
          {register && <NameInput />}
          <label>
            {t('邮箱', 'Email')}
            <input
              name="email"
              type="email"
              spellCheck={false}
              maxLength={254}
              autoComplete="username"
              placeholder="you@example.com"
              required
            />
          </label>
          <Password fresh={register} />
          {feedback}
          <button className="button primary" disabled={busy}>
            {busy ? working : register ? labels.register : labels.login}
          </button>
        </form>
        <div className="center switch">
          {register ? t('已有账号？', 'Already registered? ') : t('还没有账号？', 'New here? ')}
          <button
            disabled={busy}
            className="link"
            onClick={() => {
              reset();
              toggle(!register);
            }}
          >
            {register ? labels.login : t('免费注册', 'Create an account')}
          </button>
        </div>
        <small>
          {t(
            '本网站账号独立于桌面端。请使用单独的密码。',
            'This web account is separate from the desktop app. Use a unique password.',
          )}
        </small>
      </div>
    </div>
  );
}
function Overview({ user }: Props) {
  return (
    <>
      <h1>
        {t('你好，', 'Hello, ')}
        {user.name}
      </h1>
      <div className="card summary">
        <div>
          <small>{t('当前套餐', 'Plan')}</small>
          <h2>{current(user) ? extended : basic}</h2>
          {current(user) && (
            <small>
              {expires} {date(user.until)}
            </small>
          )}
        </div>
        <div>
          <small>{t('可用积分', 'Available credits')}</small>
          <h2>{user.credits}</h2>
        </div>
        <a href={routes.plan} className="button soft">
          {t('管理套餐', 'Manage plan')}
        </a>
      </div>
      <div className="card">
        <div className="row spread">
          <h2>{labels.drafts}</h2>
          <a className="link" href={routes.drafts}>
            {t('管理任务', 'Manage tasks')}
          </a>
        </div>
        {user.drafts.length ? (
          user.drafts.slice(0, 3).map(d => (
            <p key={d.id} className="clip">
              {d.text}
            </p>
          ))
        ) : (
          <p>
            {t(
              '还没有保存的任务。在官网体验工作台，或直接新建一条任务。',
              'No saved tasks. Explore the demo or create your own task.',
            )}
          </p>
        )}
        <a href={routes.demo} className="button soft">
          {labels.demo}
        </a>
      </div>
    </>
  );
}
function Drafts({ user, state, reload }: Props) {
  const draftKey = pendingKey + user.id;
  const [text, setText] = useState(
    () => sessionStorage.getItem(pendingKey) || sessionStorage.getItem(draftKey) || '',
  );
  useEffect(() => {
    const pending = sessionStorage.getItem(pendingKey);
    if (pending) {
      sessionStorage.setItem(draftKey, pending);
      sessionStorage.removeItem(pendingKey);
    }
  }, [draftKey]);
  const [remove, ask] = useState(0),
    [answer, setAnswer] = useState('');
  const { busy, run, feedback } = useAction();
  const [confirmModel, confirm] = useState(false);
  return (
    <>
      <h1>{labels.drafts}</h1>
      <div className="card">
        <form
          onSubmit={e => {
            e.preventDefault();
            run(
              async () => {
                await api(Api.draft, { text });
                sessionStorage.removeItem(draftKey);
                setText('');
                await reload();
              },
              t('任务已保存。', 'Task saved.'),
            );
          }}
        >
          <label>
            {t('任务内容', 'Task')}
            <textarea
              name="task"
              autoComplete="off"
              placeholder={t(
                '输入任务内容，保存后可复制到桌面端执行。',
                'Save a task to copy to your desktop later.',
              )}
              value={text}
              maxLength={maxText}
              onChange={e => {
                setText(e.target.value);
                sessionStorage.setItem(draftKey, e.target.value);
              }}
            />
          </label>
          <div className="row flow">
            <button className="button primary" disabled={busy || !text.trim()}>
              {t('保存任务', 'Save task')}
            </button>
            {state.model && (
              <button
                className="button soft"
                disabled={busy || !text.trim()}
                type="button"
                onClick={() => confirm(true)}
              >
                <BoltIcon />
                {t('在线提问', 'Ask online')}
              </button>
            )}
            <small>
              {user.drafts.length} / {current(user) ? 100 : 10}
            </small>
          </div>
        </form>
        {!state.model && (
          <small>
            {t(
              '本站暂未接入在线模型，已保存的任务可复制到桌面端运行。',
              'Online models are offline. Copy a saved task into the desktop app to run it.',
            )}
          </small>
        )}
        {feedback}
        {answer && (
          <>
            <blockquote>{answer}</blockquote>
            <Copy text={answer} />
          </>
        )}
      </div>
      {!user.drafts.length ? (
        <p>{t('暂无已保存的任务。', 'No saved tasks yet.')}</p>
      ) : (
        user.drafts.map(d => (
          <div key={d.id} className="card task">
            <small>{date(d.created)}</small>
            <p>{d.text}</p>
            <div className="row">
              <Copy text={d.text} />
              <button className="button danger" disabled={busy} onClick={() => ask(d.id)}>
                <TrashIcon />
                {t('删除', 'Delete')}
              </button>
            </div>
          </div>
        ))
      )}
      {remove > 0 && (
        <Modal title={t('确定删除这条任务？', 'Delete this task?')} close={() => ask(0)}>
          <p>{t('删除后无法恢复。', 'This cannot be undone.')}</p>
          <button
            className="button danger"
            onClick={() => {
              ask(0);
              run(async () => {
                await api(Api.remove, { id: remove });
                await reload();
              });
            }}
          >
            {t('确认删除', 'Confirm deletion')}
          </button>
        </Modal>
      )}
      {confirmModel && (
        <Modal
          title={t('发送给在线模型？', 'Send to the online model?')}
          close={() => confirm(false)}
        >
          <p>
            {t('任务文本会发送至', 'Your task will be sent to')} {state.model}。
            {t(
              '成功返回文本将扣除 1 积分，请勿提交敏感信息。',
              'A successful text response costs one credit. Avoid sensitive data.',
            )}
          </p>
          <button
            className="button primary"
            onClick={() => {
              confirm(false);
              setAnswer('');
              run(async () => {
                try {
                  setAnswer((await api<{ output: string }>(Api.run, { text })).output);
                } finally {
                  await reload();
                }
              });
            }}
          >
            {t('确认发送', 'Send')}
          </button>
        </Modal>
      )}
    </>
  );
}
function Plan({ user, reload }: Props) {
  const { busy, run, feedback } = useAction();
  return (
    <>
      <h1>{labels.plan}</h1>
      <div className="card">
        <div className="row spread">
          <h2>{current(user) ? extended : basic}</h2>
          <strong>
            {credit} {user.credits}
          </strong>
        </div>
        {current(user) && (
          <p>
            {expires} {date(user.until)}
          </p>
        )}
        <p>
          {t(
            `注册赠送 ${welcomeCredits} 积分。个人版可存 10 条任务，Pro 可存 100 条。试用 ${trialDays} 天可额外获得 ${trialCredits} 积分，到期不扣费。`,
            `Registration includes ${welcomeCredits} credits. Store 10 tasks on Personal or 100 on Pro. The ${trialDays}-day Pro trial adds ${trialCredits} credits with no automatic charges.`,
          )}
        </p>
        <button
          className="button primary"
          disabled={busy || !!user.trial}
          onClick={() =>
            run(
              async () => {
                await api(Api.trial, {});
                await reload();
              },
              t('已开通 Pro 试用。', 'Pro trial activated.'),
            )
          }
        >
          {user.trial ? t('已领取试用', 'Trial claimed') : t('免费试用 Pro', 'Try Pro free')}
        </button>
        <hr />
        <form
          onSubmit={e => {
            const form = e.currentTarget,
              body = fields(e);
            run(
              async () => {
                await api(Api.redeem, body);
                form.reset();
                await reload();
              },
              t('兑换成功。', 'Code redeemed.'),
            );
          }}
        >
          <label>
            {t('兑换积分或会员', 'Redeem credits or membership')}
            <input
              name="code"
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              placeholder={t('输入管理员发放的兑换码', 'Code from your administrator')}
              required
            />
          </label>
          <button className="button soft" disabled={busy}>
            {t('立即兑换', 'Redeem')}
          </button>
        </form>
        {feedback}
      </div>
      <div className="card">
        <h2>{t('近期积分明细', 'Recent activity')}</h2>
        {user.ledger.map(r => (
          <div key={r.id} className="line row spread">
            <span>{reason[r.reason]}</span>
            <small>{date(r.created)}</small>
            <strong>
              {r.delta > 0 ? '+' : ''}
              {r.delta}
            </strong>
          </div>
        ))}
      </div>
    </>
  );
}
function Settings({ user, reload }: Props) {
  const name = useAction(),
    pw = useAction();
  return (
    <>
      <h1>{labels.settings}</h1>
      <form
        className="card"
        onSubmit={e => {
          const data = fields(e);
          name.run(async () => {
            await api(Api.profile, data);
            await reload();
          }, msg);
        }}
      >
        <strong>{user.email}</strong>
        <NameInput value={user.name} />
        <button className="button primary" disabled={name.busy}>
          {t('保存修改', 'Save changes')}
        </button>
        {name.feedback}
      </form>
      <form
        className="card"
        onSubmit={e => {
          const form = e.currentTarget,
            data = fields(e);
          pw.run(
            async () => {
              await api(Api.password, data);
              form.reset();
            },
            t('密码已更新，其他设备已退出。', 'Password updated. Other devices are signed out.'),
          );
        }}
      >
        <h2>{t('修改密码', 'Change password')}</h2>
        <input type="hidden" name="username" autoComplete="username" value={user.email} />
        <Password name="current" label={t('当前密码', 'Current password')} />
        <Password fresh label={t('新密码', 'New password')} />
        <button className="button primary" disabled={pw.busy}>
          {t('更新密码', 'Update password')}
        </button>
        {pw.feedback}
      </form>
    </>
  );
}
function Console({ user, reload }: Props) {
  const [admin, set] = useState<Admin>(),
    [code, show] = useState(''),
    [error, fail] = useState('');
  const { busy, run, feedback } = useAction();
  async function load() {
    set(await api<Admin>(Api.console));
  }
  useEffect(() => {
    if (user.admin) load().catch(e => fail(e.message));
  }, [user.admin]);
  if (!user.admin) return <p>{t('当前账户没有管理权限。', 'Administrator access required.')}</p>;
  if (!admin) return <p role="status">{error || working}</p>;
  return (
    <>
      <h1>{labels.admin}</h1>
      <div className="card">
        <h2>{t('发放兑换码', 'Issue a code')}</h2>
        <p>
          {t('未使用的兑换码', 'Unused codes')} {admin.unused}
        </p>
        <form
          onSubmit={e => {
            const data = fields(e);
            run(async () => {
              show((await api<{ code: string }>(Api.issue, data)).code);
              await load();
            });
          }}
        >
          <label>
            {credit}
            <input
              autoComplete="off"
              name="credits"
              type="number"
              min="1"
              max="100000"
              defaultValue="100"
              required
            />
          </label>
          <label>
            {t('Pro 天数（0 表示仅积分）', 'Pro days (0 for credits only)')}
            <input
              autoComplete="off"
              name="days"
              type="number"
              min="0"
              max="365"
              defaultValue="0"
              required
            />
          </label>
          <button className="button primary" disabled={busy}>
            {t('生成一次性兑换码', 'Generate single-use code')}
          </button>
        </form>
        {code && (
          <div role="status">
            <p>{t('请立即保存，此码仅显示一次。', 'Save this code now. It is shown only once.')}</p>
            <pre>{code}</pre>
            <Copy text={code} />
          </div>
        )}
        {feedback}
      </div>
      <div className="card">
        <h2>{t('版本管理', 'Releases')}</h2>
        {!admin.releases.length && (
          <p>
            {t(
              '暂无安装包。请在服务器上导入已构建的安装包。',
              'No packages. Import a build on the server.',
            )}
          </p>
        )}
        {admin.releases.map(r => (
          <div key={r.id} className="row spread line">
            <strong>
              {r.version} · {Platform[r.platform]}
            </strong>
            <button
              className="button soft"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(Api.visibility, { id: r.id, visible: !r.visible });
                  await load();
                  await reload();
                })
              }
            >
              {r.visible ? t('下架', 'Hide') : t('上架', 'Publish')}
            </button>
          </div>
        ))}
      </div>
      <div className="card">
        <h2>{t('最近注册的用户', 'Recent users')}</h2>
        {admin.users.map(u => (
          <div className="row spread line" key={u.id}>
            <div>
              <strong>{u.name}</strong>
              <small>{u.email}</small>
            </div>
            <span>
              {u.until > Date.now() ? extended : basic} · {u.credits} {credit}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
function Center(props: Props) {
  const { user } = props;
  const out = useAction();
  const links = [
    ['portal', UserCircleIcon, Overview],
    ['drafts', DocumentTextIcon, Drafts],
    ['plan', CreditCardIcon, Plan],
    ['settings', Cog6ToothIcon, Settings],
    ['admin', ShieldCheckIcon, Console],
  ] as const;
  const Screen = links.find(([id]) => path === routes[id])?.[2] || Overview;
  return (
    <div className="wrap workspace">
      <aside className="sidebar">
        {links.map(([id, Icon]) =>
          id === 'admin' && !user.admin ? null : (
            <a key={id} aria-current={path === routes[id] ? 'page' : undefined} href={routes[id]}>
              <Icon />
              {labels[id]}
            </a>
          ),
        )}
        <button
          disabled={out.busy}
          onClick={() =>
            out.run(async () => {
              await api(Api.logout, {});
              sessionStorage.removeItem(pendingKey + user.id);
              sessionStorage.removeItem(pendingKey);
              location.replace(routes.portal);
            })
          }
        >
          <ArrowRightOnRectangleIcon />
          {t('退出登录', 'Sign out')}
        </button>
        {out.feedback}
      </aside>
      <div className="content">
        <Screen {...props} />
      </div>
    </div>
  );
}
export default function Portal(props: { state: State } & PageProps) {
  return (
    <div className="subpage">
      {props.state.user ? <Center {...props} user={props.state.user} /> : <Auth {...props} />}
    </div>
  );
}
