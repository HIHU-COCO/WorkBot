import {
  ArrowUpRightIcon,
  ChartBarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentTextIcon,
  PresentationChartBarIcon,
} from '@heroicons/react/24/outline';

import { Checklist, Presentation, Report } from './loginArt';
import { routes, t, usePanel } from './shared';

const labels = {
  search: t('自然搜索', 'Search'),
  campaign: t('线上推广', 'Campaigns'),
  referrals: t('客户推荐', 'Referrals'),
  update: t('项目进度汇报', 'Project update'),
  actions: t('会议行动清单', 'Meeting actions'),
  confirm: t('确认需求清单', 'Confirm requirements'),
  schedule: t('更新项目排期', 'Update schedule'),
  invite: t('发送评审邀请', 'Send invitations'),
};

// Keep the order aligned with the case links on the home page.
const examples = [
  {
    Art: Report,
    Icon: ChartBarIcon,
    title: [t('把复杂的表格，', 'Turn spreadsheets'), t('变成直观的图表。', 'into clear charts.')],
    summary: t(
      '对比不同渠道的订单量，找出增长最快的渠道。',
      'Compare orders and see which channel grew fastest.',
    ),
    name: t('渠道增长报告', 'Channel growth report'),
  },
  {
    Art: Presentation,
    Icon: PresentationChartBarIcon,
    title: [t('把项目周报，', 'Turn a weekly report'), t('做成演示文稿。', 'into a slide deck.')],
    summary: t(
      '用五页幻灯片，讲清楚进度、风险和下周计划。',
      'Cover progress, risks and next steps in five slides.',
    ),
    name: t('项目进度汇报', 'Project update'),
  },
  {
    Art: Checklist,
    Icon: DocumentTextIcon,
    title: [t('把会议记录，', 'Meeting over?'), t('整理成待办清单。', 'Your task list is ready.')],
    summary: t(
      '从会议记录里提取待办事项、负责人和截止时间。',
      'Pull tasks, owners and deadlines from meeting notes.',
    ),
    name: t('会议行动清单', 'Meeting actions'),
  },
];

export function LoginShowcase() {
  const [index, select] = usePanel('case', examples.length);
  const { Art, Icon, title, summary, name } = examples[index];
  return (
    <section className="login-showcase" data-slide={index} aria-label={t('使用案例', 'Use cases')}>
      <div className="login-art" aria-hidden="true">
        <div className="login-window">
          <div className="login-chrome">
            <i />
            <i />
            <i />
            <b />
          </div>
          <svg viewBox="0 0 434 311" fill="#28466a">
            <Art labels={labels} />
          </svg>
        </div>
      </div>
      <div className="login-caption" aria-live="polite" aria-atomic="true">
        <h2>
          {title[0]}
          <br />
          {title[1]}
        </h2>
        <p>{summary}</p>
        <a className="row" href={routes.home + '?case=' + index + '#cases'}>
          <Icon />
          {name}
          <ArrowUpRightIcon />
        </a>
      </div>
      <div className="login-controls">
        <button
          aria-label={t('上一个案例', 'Previous example')}
          onClick={() => select((index + examples.length - 1) % examples.length)}
        >
          <ChevronLeftIcon />
        </button>
        {examples.map((item, i) => (
          <button
            key={item.name}
            aria-label={item.name}
            aria-pressed={index === i}
            onClick={() => select(i)}
          />
        ))}
        <button
          aria-label={t('下一个案例', 'Next example')}
          onClick={() => select((index + 1) % examples.length)}
        >
          <ChevronRightIcon />
        </button>
      </div>
    </section>
  );
}
