import { ChartBarIcon, ChevronLeftIcon, ChevronRightIcon, DocumentTextIcon, PresentationChartBarIcon } from '@heroicons/react/24/outline';
import { useState } from 'react';

import { Checklist, Presentation, Report } from '../../../../apps/web/src/loginArt';
import { i18nService } from '../../services/i18n';

const examples = [
  { Art: Report, Icon: ChartBarIcon, title: 'wbReportTitle', summary: 'wbReportSummary', name: 'wbReportName' },
  { Art: Presentation, Icon: PresentationChartBarIcon, title: 'wbDeckTitle', summary: 'wbDeckSummary', name: 'wbDeckName' },
  { Art: Checklist, Icon: DocumentTextIcon, title: 'wbTasksTitle', summary: 'wbTasksSummary', name: 'wbTasksName' },
];

export default function WorkBotShowcase() {
  const [index, setIndex] = useState(0);
  const select = (i: number) => setIndex((i + examples.length) % examples.length);
  const t = i18nService.t.bind(i18nService);
  const { Art, Icon, title, summary, name } = examples[index];
  const labels = {
    search: t('wbSearch'), campaign: t('wbCampaign'), referrals: t('wbReferral'),
    update: t('wbDeckName'), actions: t('wbTasksName'), confirm: t('wbConfirm'),
    schedule: t('wbSchedule'), invite: t('wbInvite'),
  };

  return (
    <section className="wb-cases" data-slide={index} aria-label={t('loginShowcaseRegionLabel')}
      aria-roledescription={t('loginShowcaseCarousel')}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          select(index + (event.key === 'ArrowLeft' ? -1 : 1));
        }
      }}>
      <div className="login-art" aria-hidden="true">
        <div className="login-window">
          <div className="login-chrome"><i /><i /><i /><b /></div>
          <svg viewBox="0 0 434 311" fill="#28466a"><Art labels={labels} /></svg>
        </div>
      </div>
      <div className="wb-caption" aria-live="polite" aria-atomic="true">
        <h2>{t(title)}</h2>
        <p>{t(summary)}</p>
        <span><Icon aria-hidden="true" />{t(name)}</span>
      </div>
      <div className="wb-controls">
        <button type="button" aria-label={t('loginShowcasePrevious')} onClick={() => select(index - 1)}><ChevronLeftIcon aria-hidden="true" /></button>
        {examples.map((item, i) => (
          <button type="button" key={item.name} aria-label={t(item.name)} aria-pressed={i === index} onClick={() => select(i)} />
        ))}
        <button type="button" aria-label={t('loginShowcaseNext')} onClick={() => select(index + 1)}><ChevronRightIcon aria-hidden="true" /></button>
      </div>
    </section>
  );
}
