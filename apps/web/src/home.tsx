import {
  ArrowDownTrayIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ChartBarIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  CommandLineIcon,
  CubeIcon,
  DocumentTextIcon,
  FolderOpenIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  PlayIcon,
  PresentationChartBarIcon,
  PuzzlePieceIcon,
  Squares2X2Icon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import { useState } from 'react';

import { Api, maxText } from '../contract.ts';
import bot from './bot.svg';
import {
  api,
  Copy,
  en,
  isPages,
  labels,
  Modal,
  type PageProps,
  pendingKey,
  project,
  root,
  routes,
  t,
  useAction,
  usePanel,
  windowsInstaller,
} from './shared';

const demos = [
  [PencilSquareIcon, t('新建任务', 'New task')],
  [UserGroupIcon, t('专家广场', 'Experts')],
  [Squares2X2Icon, t('岗位套件', 'Job kits')],
  [PuzzlePieceIcon, t('技能与连接器', 'Skills')],
  [ClockIcon, t('定时任务', 'Schedules')],
  [CubeIcon, t('DSH 插件', 'DSH plugins')],
] as const;
const scenes = [
  [
    ChartBarIcon,
    t('数据分析', 'Data analysis'),
    t(
      '分析本季度各渠道的订单数据，标出增长最快的渠道，生成可视化报告。',
      'Compare orders by channel this quarter and visualize the fastest-growing channel.',
    ),
    t('看清订单从哪里来', 'Find out where orders come from'),
    t('渠道增长报告', 'Channel growth report'),
  ],
  [
    PresentationChartBarIcon,
    t('制作 PPT', 'Slides'),
    t(
      '把这份项目周报做成五页汇报 PPT，重点展示进度、风险和下周计划。',
      'Turn this weekly report into five slides covering progress, risks and next steps.',
    ),
    t('把项目进展讲清楚', 'Tell the story of your project'),
    t('项目进度汇报', 'Project progress'),
  ],
  [
    DocumentTextIcon,
    t('整理文档', 'Documents'),
    t(
      '从会议记录中提取关键决策和待办事项，按负责人和截止时间排序。',
      'Extract decisions and actions from the meeting notes, sorted by owner and due date.',
    ),
    t('把会议记录变成行动清单', 'Turn meeting notes into actions'),
    t('会议行动清单', 'Meeting actions'),
  ],
  [
    CalendarDaysIcon,
    t('定时汇总', 'Schedule'),
    t(
      '每周五下午五点，汇总本周工作记录，整理成一份周报草稿。',
      'Every Friday at 5 pm, turn my work log into a draft weekly report.',
    ),
    t('每周五，准时收到周报草稿', 'A fresh report every Friday'),
    t('每周工作总结', 'Weekly summary'),
  ],
] as const;
const panels = [
  [],
  [
    t('数据分析师', 'Data analyst'),
    t('演示设计师', 'Slide designer'),
    t('会议助理', 'Meeting assistant'),
    t('项目经理', 'Project manager'),
  ],
  [
    t('电商运营', 'Commerce'),
    t('产品经理', 'Product'),
    t('行政办公', 'Office'),
    t('团队管理', 'Leadership'),
  ],
  [
    t('Excel 表格', 'Excel'),
    t('PowerPoint 演示', 'PowerPoint'),
    t('Word 文档', 'Word'),
    t('日历连接器', 'Calendar'),
  ],
  [
    t('每月渠道分析', 'Monthly analytics'),
    t('周一例会汇报', 'Monday briefing'),
    t('每日待办整理', 'Daily tasks'),
    t('周五工作总结', 'Friday report'),
  ],
  [
    t('数据可视化', 'Data visualization'),
    t('幻灯片生成', 'Slide builder'),
    t('文档提取', 'Text extraction'),
    t('日程提醒', 'Reminders'),
  ],
];
const models = ['DeepSeek', 'Qwen', 'Kimi'];

function Demo({ state, reload }: PageProps) {
  const [selected, select] = usePanel('view', demos.length),
    [text, write] = useState(''),
    [show, modal] = useState(false);
  const [saved, save] = useState(false);
  const action = useAction();
  function choose(i: number) {
    write(scenes[i][2]);
    select(0);
  }
  function submit() {
    if (text.trim()) {
      save(false);
      action.reset();
      modal(true);
    }
  }
  return (
    <section className="wrap demo" id="demo" aria-label={labels.demo}>
      <div className="tabs">
        {demos.map(([Icon, label], i) => (
          <button key={label} aria-pressed={selected === i} onClick={() => select(i)}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="frame">
        <div className="desk">
          <aside className="rail">
            <div className="traffic" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            {demos.map(([Icon, label], i) => (
              <button
                key={label}
                aria-pressed={selected === i}
                className={selected === i ? 'active' : ''}
                onClick={() => select(i)}
              >
                <Icon />
                {label}
              </button>
            ))}
            <div className="recent">{t('最近任务', 'Recent examples')}</div>
            {scenes.slice(0, 2).map((s, i) => (
              <button key={s[4]} onClick={() => choose(i)}>
                <FolderOpenIcon />
                {s[4]}
              </button>
            ))}
          </aside>
          <div className="stage">
            <div className="stage-top">
              <span className="row">
                <img src={root + 'mark.svg'} alt="" width="22" height="22" />
                WorkBot
              </span>
              <span className="preview">{t('交互演示', 'Interactive preview')}</span>
            </div>
            {selected === 0 ? (
              <div className="welcome">
                <h2>{t('今天想完成什么？', 'What can I help you with?')}</h2>
                <div className="composer">
                  <textarea
                    name="demoTask"
                    autoComplete="off"
                    aria-label={t('任务内容', 'Task')}
                    maxLength={maxText}
                    value={text}
                    onChange={e => write(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        submit();
                      }
                    }}
                    placeholder={t(
                      '描述一个任务，或试试下方示例…',
                      'Describe a task or pick an example…',
                    )}
                  />
                  <div className="row spread">
                    <label className="model row">
                      <CommandLineIcon />
                      <select
                        name="demoModel"
                        autoComplete="off"
                        aria-label={t('演示模型', 'Preview model')}
                      >
                        {models.map(m => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                      <ChevronDownIcon />
                    </label>
                    <button
                      className="send"
                      disabled={!text.trim()}
                      onClick={submit}
                      aria-label={t('发送任务', 'Send task')}
                    >
                      <ArrowUpIcon />
                    </button>
                  </div>
                </div>
                <div className="shortcuts">
                  {scenes.map(([Icon, label], i) => (
                    <button key={label} onClick={() => choose(i)}>
                      <Icon />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="welcome">
                <h2>{demos[selected][1]}</h2>
                <div className="sample-grid">
                  {panels[selected].map((label, i) => {
                    const Icon = scenes[i][0];
                    return (
                      <button key={label} onClick={() => choose(i)}>
                        <Icon />
                        <strong>{label}</strong>
                        <ArrowRightIcon />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <small className="center">
              {t(
                '演示仅展示客户端操作，不会读取文件或执行任务。',
                'Preview only. No files are read and no tasks are run.',
              )}
            </small>
          </div>
        </div>
      </div>
      {show && (
        <Modal
          title={
            saved
              ? t('已保存到我的任务', 'Saved to My tasks')
              : t('带上这条任务去工作', 'Take this task with you')
          }
          close={() => modal(false)}
        >
          <p>
            {isPages
              ? t(
                  '这里仅演示操作。复制任务后，你可以粘贴到 WorkBot 桌面端执行。',
                  'This is a preview. Copy your task and run it in the WorkBot desktop app.',
                )
              : t(
                  '复制到桌面客户端执行，或保存到网站账户，稍后继续。',
                  'Copy to the desktop app to run, or save to your web account for later.',
                )}
          </p>
          <blockquote>{text}</blockquote>
          <div className="row flow">
            <Copy text={text} />
            {isPages ? (
              <a className="button primary" href={routes.docs}>
                {t('桌面端入门', 'Desktop guide')}
              </a>
            ) : saved ? (
              <a className="button primary" href={routes.drafts}>
                {labels.drafts}
              </a>
            ) : (
              <button
                className="button primary"
                disabled={action.busy}
                onClick={() => {
                  if (!state.user) {
                    sessionStorage.setItem(pendingKey, text);
                    location.assign(routes.drafts);
                    return;
                  }
                  action.run(async () => {
                    await api(Api.draft, { text });
                    save(true);
                    await reload();
                  });
                }}
              >
                {state.user ? t('保存任务', 'Save task') : t('登录并保存', 'Sign in to save')}
              </button>
            )}
          </div>
          {action.feedback}
        </Modal>
      )}
    </section>
  );
}
function Cases() {
  const [i, choose] = usePanel('case', scenes.length);
  const [, , prompt, heading, title] = scenes[i];
  const items = [
    [t('自然搜索', 'Search'), t('线上推广', 'Campaigns'), t('客户推荐', 'Referrals')],
    [t('项目概览', 'Overview'), t('交付里程碑', 'Milestones'), t('下周计划', 'Next steps')],
    [
      t('确认需求清单', 'Confirm requirements'),
      t('更新项目排期', 'Update schedule'),
      t('发送评审邀请', 'Send invitations'),
    ],
    [
      t('汇总本周任务', 'Review recent tasks'),
      t('提取重要进展', 'Highlight progress'),
      t('生成周报草稿', 'Draft report'),
    ],
  ];
  return (
    <section className="wrap cases" id="cases">
      <h2>{t('看看 WorkBot 能做什么', 'See WorkBot at work')}</h2>
      <div className="tabs">
        {scenes.map(([Icon, label], index) => (
          <button key={label} aria-pressed={i === index} onClick={() => choose(index)}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="case-layout">
        <div>
          <h3>{heading}</h3>
          <p>{prompt}</p>
          <Copy text={prompt} />
        </div>
        <div className={'paper p' + i}>
          <div className="row spread">
            <strong>{title}</strong>
            <small>{t('示例数据', 'Example')}</small>
          </div>
          {items[i].map((label, index) => (
            <div key={label} className="line row">
              {i === 0 ? (
                <>
                  <span>{label}</span>
                  <b style={{ width: [46, 31, 17][index] + '%' }} />
                  {[48, 32, 20][index]}%
                </>
              ) : (
                <>
                  <CheckCircleIcon />
                  {label}
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
export function Home(props: PageProps) {
  const win = props.state.releases.find(r => r.platform === 'win');
  return (
    <div className="landing">
      <section className="wrap hero">
        <div className="intro">
          <h1>
            <b translate="no" style={{ fontWeight: 'inherit' }}>
              WorkBot
            </b>
            <span>{t('你的 AI 办公搭档', 'Your AI work companion')}</span>
          </h1>
          <p>
            {t(
              '整理表格、撰写报告、制作 PPT。把任务交给 WorkBot，让它在你的电脑上一步步完成。',
              'Analyze spreadsheets, write reports and build slides. Give WorkBot a task and let it work on your computer.',
            )}
          </p>
          {isPages ? (
            <>
              <div className="row hero-actions">
                {windowsInstaller && (
                  <a className="button primary" href={windowsInstaller}>
                    <ArrowDownTrayIcon />
                    {t('下载 Windows 版', 'Get for Windows')}
                  </a>
                )}
                <a className={windowsInstaller ? 'button outline' : 'button primary'} href="#demo">
                  <PlayIcon />
                  {t('在线体验', 'Try it now')}
                </a>
                {!windowsInstaller && (
                  <a className="button outline" href={routes.docs}>
                    <BookOpenIcon />
                    {t('入门指南', 'Quickstart')}
                  </a>
                )}
              </div>
              <div className="meta row">
                {windowsInstaller && <span>{t('Windows x64 · 未签名', 'Windows x64 · Unsigned')}</span>}
                <a href={project}>
                  {t('查看 WorkBot 源码', 'View WorkBot on GitHub')}
                  <ArrowRightIcon />
                </a>
              </div>
            </>
          ) : (
            <>
              <div className="row hero-actions">
                <a className="button primary" href={routes.downloads}>
                  {win ? (
                    <svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
                      <path d="M1 1h8.4v8.4H1zm9.6 0H19v8.4h-8.4zM1 10.6h8.4V19H1zm9.6 0H19V19h-8.4z" />
                    </svg>
                  ) : (
                    <ArrowDownTrayIcon />
                  )}
                  {win ? t('下载 Windows 版', 'Get for Windows') : t('下载 WorkBot', 'Get WorkBot')}
                </a>
                <a className="button outline" href="#demo">
                  <PlayIcon />
                  {t('在线体验', 'Try it now')}
                </a>
              </div>
              <div className="meta row">
                {win && <span>v{win.version}</span>}
                <a href={routes.downloads}>
                  {en ? 'Platforms & releases' : '全部平台与历史版本'} <ArrowRightIcon />
                </a>
              </div>
            </>
          )}
        </div>
        <img className="bot" width="680" height="520" src={bot} alt="" fetchPriority="high" />
      </section>
      <Demo {...props} />
      <Cases />
      <section className="wrap closing">
        <PaperAirplaneIcon />
        <h2>{t('从第一条任务开始', 'Start your first task')}</h2>
        <a className="button primary" href={routes.docs}>
          {t('阅读入门指南', 'Read the quickstart')}
        </a>
      </section>
    </div>
  );
}
