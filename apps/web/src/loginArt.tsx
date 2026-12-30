import './loginArt.css';

type LoginLabels = {
  search: string;
  campaign: string;
  referrals: string;
  update: string;
  actions: string;
  confirm: string;
  schedule: string;
  invite: string;
};

const line =
  'M0 93 C20 85 29 46 56 56 S85 87 113 52 S153 37 168 46 S202 42 224 21 S268 14 286 34 S313 63 333 37 S358 52 378 23 S407 11 424 19';

export function Report({ labels }: { labels: LoginLabels }) {
  const metrics = [
    [labels.search, 48, '#348aff'],
    [labels.campaign, 32, '#23c7a2'],
    [labels.referrals, 20, '#51bbef'],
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

export function Presentation({ labels }: { labels: LoginLabels }) {
  return (
    <>
      <rect width="434" height="311" fill="white" rx="10" />
      <path d="M0 72 Q120 42 192 81 T434 32 V0 H0Z" fill="#ffe6d8" />
      <circle cx="355" cy="65" r="40" fill="#ff965d" />
      <text x="30" y="125" fontSize="27" fontWeight="700">
        {labels.update}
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

export function Checklist({ labels }: { labels: LoginLabels }) {
  return (
    <>
      <rect width="434" height="311" fill="white" rx="10" />
      <text x="31" y="53" fontSize="24" fontWeight="700">
        {labels.actions}
      </text>
      <path d="M32 76 H398" stroke="#e7edf1" strokeWidth="2" />
      {[
        labels.confirm,
        labels.schedule,
        labels.invite,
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
