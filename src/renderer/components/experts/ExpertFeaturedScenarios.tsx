import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import type { PresetAgent } from '@shared/agent/presets';
import React, { useEffect, useRef, useState } from 'react';

import { i18nService } from '../../services/i18n';
import AgentAvatarIcon from '../agent/AgentAvatarIcon';
import { MANAGEMENT_PAGE_TITLE_TEXT, MANAGEMENT_TITLE_TEXT } from '../common/managementTypography';
import { EXPERT_SCENARIO_STYLES } from './catalog';
import type { PlazaCatalog } from './scenarioPresentation';

interface ExpertFeaturedScenariosProps {
  categories: PlazaCatalog['categories'];
  onSelect: (preset: PresetAgent, scenarioId: string) => void;
}

const ExpertFeaturedScenarios: React.FC<ExpertFeaturedScenariosProps> = ({ categories, onSelect }) => {
  const railRef = useRef<HTMLDivElement>(null);
  const [canBack, setCanBack] = useState(false);
  const [canNext, setCanNext] = useState(false);
  const t = (key: string) => i18nService.t(key);
  const language = i18nService.getLanguage();

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      setCanBack(rail.scrollLeft > 2);
      setCanNext(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2);
    };
    update();
    rail.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    return () => { rail.removeEventListener('scroll', update); observer.disconnect(); };
  }, [categories, language]);

  if (!categories.length) return null;

  return <section aria-label={t('expertFeatured')} className="relative">
    <div ref={railRef} role="group" tabIndex={0} aria-label={t('expertFeatured')} className="scrollbar-hidden grid snap-x snap-proximity auto-cols-[max(min(244px,100%),calc((100%_-_3rem)/4))] grid-flow-col gap-4 overflow-x-auto overscroll-x-contain scroll-px-12 motion-safe:scroll-smooth rounded-[20px] pb-1 outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
      {categories.map(category => {
        const title = t(category.titleKey);
        return <div key={category.id} className="relative isolate snap-start overflow-hidden rounded-[20px] border border-border bg-surface p-5">
          <div aria-hidden="true" className={`pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b ${EXPERT_SCENARIO_STYLES[category.accent]}`} />
          <img src={category.artwork} alt="" width={112} height={112} draggable={false} className="pointer-events-none absolute -right-1 -top-3 h-28 w-28 select-none object-contain opacity-80 dark:opacity-60" />
          <div className="relative flex min-h-16 items-start pt-2">
            <h2 title={title} className={`max-w-[calc(100%-5rem)] ${MANAGEMENT_PAGE_TITLE_TEXT} font-semibold leading-6 text-foreground`}>{title}</h2>
          </div>
          <div className="relative mt-2">{category.featured.map(preset => {
            const name = language === 'en' ? preset.nameEn : preset.name;
            return <button data-expert-id={preset.id} data-expert-scenario={category.scenarioId} key={preset.id} type="button" onClick={() => onSelect(preset, category.scenarioId)}
              onFocus={event => event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
              className="group -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2 rounded-xl px-2 py-2 text-left text-foreground transition-colors hover:bg-surface/70 focus-visible:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50">
              <AgentAvatarIcon value={preset.icon} expertFallback className="h-6 w-6" />
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span title={name} className={`min-w-0 truncate ${MANAGEMENT_TITLE_TEXT} leading-6`}>{name}</span>
                {preset.isNew && <span className="inline-flex h-4 shrink-0 items-center rounded-[4px] bg-[#ff4f6d] px-1.5 text-[10px] font-semibold leading-none text-white">{t('newFeatureBadge')}</span>}
              </span>
              <ChevronRightIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted opacity-50 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
            </button>;
          })}</div>
        </div>;
      })}
    </div>
    {canBack && <div className="pointer-events-none absolute inset-y-0 left-0 flex w-12 items-center bg-gradient-to-r from-background via-background to-transparent">
      <button type="button" aria-label={t('expertPreviousScenarios')}
        onClick={() => railRef.current?.scrollBy({ left: -railRef.current.clientWidth * 0.8 })}
        className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border border-border bg-background text-secondary shadow-sm transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
        <ChevronLeftIcon aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>}
    {canNext && <div className="pointer-events-none absolute inset-y-0 right-0 flex w-12 items-center justify-end bg-gradient-to-l from-background via-background to-transparent">
      <button type="button" aria-label={t('expertNextScenarios')}
        onClick={() => railRef.current?.scrollBy({ left: railRef.current.clientWidth * 0.8 })}
        className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border border-border bg-background text-secondary shadow-sm transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
        <ChevronRightIcon aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>}
  </section>;
};

export default ExpertFeaturedScenarios;
