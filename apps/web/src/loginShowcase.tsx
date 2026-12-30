import {
  ArrowUpRightIcon,
  ChartBarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentTextIcon,
  PresentationChartBarIcon,
} from '@heroicons/react/24/outline';

import { routes, t, usePanel } from './shared';

const line =
  'M0 93 C20 85 29 46 56 56 S85 87 113 52 S153 37 168 46 S202 42 224 21 S268 14 286 34 S313 63 333 37 S358 52 378 23 S407 11 424 19';

function Report() {
  const metrics = [
    [t('自然搜索', 'Search'), 48, '#348aff'],
    [t('线上推广', 'Campaigns'), 32, '#23c7a2'],
    [t('客户推荐', 'Referrals'), 20, '#51bbef'],
  ] as const;
  return (
    <>
      <defs>
        <linearGradient id="report-fill" x2="0" y2="1">
          <stop stopColor="#72beff" stopOpacity=".48" />
          <stop offset="1" stopColor="#72beff" stopOpacity=".04" />
        </linearGradient>
      </defs>
      {metrics.map(([label, value, color], i) => (
        <g key={label} transform={`translate(${i * 148} 0)`}>
          <rect width="138" height="76" fill="white" rx="9" />
          <circle cx="38" cy="38" r="23" fill="none" stroke="#e9f1fa" strokeWidth="6" />
          <circle
            cx="38"
            cy="38"
            r="23"
            fill="none"
            stroke={color}
            strokeWidth="6"
            pathLength="100"
            strokeDasharray={`${value} 100`}
            strokeLinecap="round"
            transform="rotate(-90 38 38)"
          />
          <text x="38" y="42" textAnchor="middle" fontSize="12" fontWeight="700">
            {value}%
          </text>
          <text x="71" y="34" fontSize="11">
            {label}
          </text>
          <rect x="71" y="44" width="46" height="5" rx="2.5" fill="#dee9f5" />
        </g>
      ))}
      <rect y="86" width="434" height="135" fill="white" rx="9" />
      <g transform="translate(5 106)">
        {[12, 40, 68, 96].map(y => (
          <path key={y} d={`M0 ${y} h424`} stroke="#ebf0f8" />
        ))}
        <path d={line + ' V106 H0 Z'} fill="url(#report-fill)" />
        <path d={line} fill="none" stroke="#348aff" strokeWidth="2.2" />
        <path d="M245 8 V106" stroke="#438dff" strokeDasharray="3 3" />
        <circle cx="245" cy="9" r="4.5" stroke="#348aff" strokeWidth="2.5" fill="white" />
        <rect x="222" y="-16" width="46" height="18" rx="5" fill="#348aff" />
        <text x="245" y="-3" textAnchor="middle" fill="white" fontSize="11">
          +32%
        </text>
      </g>
      <rect y="231" width="212" height="80" fill="white" rx="9" />
      <rect x="222" y="231" width="212" height="80" fill="white" rx="9" />
      {metrics.map(([label, , color], i) => (
        <g key={label} transform={`translate(14 ${246 + i * 21})`}>
          <rect width="9" height="9" fill={color} rx="3" />
          <path
            d="M21 4 h38 M84 4 h91 M250 4 h88 M367 4 h30"
            stroke="#e1ebf6"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path d={`M84 4 h${69 - i * 14}`} stroke={color} strokeWidth="6" strokeLinecap="round" />
          <circle cx="228" cy="4" r="6" fill="#30ceac" />
          <path d="M225 4 l2 2 4-4" fill="none" stroke="white" strokeWidth="1.6" />
        </g>
      ))}
    </>
  );
}

function Presentation() {
  return (
    <>
      <rect width="434" height="311" fill="white" rx="10" />
      <path d="M0 72 Q120 42 192 81 T434 32 V0 H0Z" fill="#ffe6d8" />
      <circle cx="355" cy="65" r="40" fill="#ff965d" />
      <text x="30" y="125" fontSize="27" fontWeight="700">
        {t('项目进度汇报', 'Project update')}
      </text>
      <path d="M33 149 H166 M33 164 H130" stroke="#e4e8f4" strokeWidth="7" strokeLinecap="round" />
      {[33, 66, 48, 111, 93, 137].map((height, i) => (
        <rect
          key={height}
          x={42 + i * 58}
          y={277 - height}
          width="33"
          height={height}
          rx="6"
          fill={i % 2 ? '#ff9464' : '#ffcf9d'}
        />
      ))}
      <path d="M25 277 H402" stroke="#e7e9ef" strokeWidth="2" />
    </>
  );
}

function Checklist() {
  return (
    <>
      <rect width="434" height="311" fill="white" rx="10" />
      <text x="31" y="53" fontSize="24" fontWeight="700">
        {t('会议行动清单', 'Meeting actions')}
      </text>
      <path d="M32 76 H398" stroke="#e7edf1" strokeWidth="2" />
      {[
        t('确认需求清单', 'Confirm requirements'),
        t('更新项目排期', 'Update schedule'),
        t('发送评审邀请', 'Send invitations'),
      ].map((task, i) => (
        <g key={task} transform={`translate(32 ${101 + i * 68})`}>
          <circle cx="14" cy="14" r="14" fill={i < 2 ? '#20b995' : '#dcebf0'} />
          {i < 2 && <path d="M7 14 l5 5 9-10" stroke="white" strokeWidth="3" fill="none" />}
          <text x="46" y="20" fontSize="17">
            {task}
          </text>
          <rect x="46" y="32" width={160 - i * 19} height="7" rx="3.5" fill="#e4edf3" />
          <rect x="302" y="7" width="66" height="23" rx="11" fill={i < 2 ? '#caf5e6' : '#e4edf3'} />
        </g>
      ))}
    </>
  );
}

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
            <Art />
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
