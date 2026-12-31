import { ArrowPathIcon, ClockIcon, FilmIcon, PhotoIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { MediaKind } from '@shared/workbotMedia';
import { useEffect, useId, useRef } from 'react';

import { i18nService } from '../../../services/i18n';
import Modal from '../../common/Modal';
import StudioPreview from './StudioPreview';
import { isPending, studioStatus, useStudioJobs } from './useStudioJobs';

const t = (key: string) => i18nService.t(key);
const iconButton = 'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-secondary hover:bg-surface-raised hover:text-foreground';

export default function WorkBotMediaStudio({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  const studio = useStudioJobs();
  const dateFormat = new Intl.DateTimeFormat(i18nService.getLanguage(), {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  useEffect(() => {
    const trigger = document.activeElement;
    close.current?.focus();
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <Modal onClose={onClose} onEscape={onClose}
      overlayClassName="fixed inset-0 z-[10050] modal-backdrop flex items-center justify-center p-3 sm:p-6"
      className="w-full max-w-[820px]">
      <section role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="max-h-[90vh] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-background p-4 text-foreground shadow-modal sm:p-6 [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-[-2px] [&_button:focus-visible]:outline-primary"
        onKeyDown={event => {
          if (event.key === 'Escape') return;
          event.stopPropagation();
          if (event.key !== 'Tab') return;
          const items = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), video[controls]');
          const first = items[0];
          const last = items[items.length - 1];
          if (document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }}>
        <header className="mb-4 flex items-center gap-2">
          <ClockIcon className="h-5 w-5" aria-hidden="true" />
          <h2 id={titleId} className="text-base font-semibold">{t('studioHistory')}</h2>
          <button type="button" className={iconButton + ' ml-auto'} onClick={studio.reload} disabled={studio.busy}
            aria-label={t('studioRefresh')} title={t('studioRefresh')}>
            <ArrowPathIcon className={`h-4 w-4 ${studio.loading ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
          </button>
          <button ref={close} className={iconButton + ' -mr-1.5'} type="button" onClick={onClose} aria-label={t('close')}>
            <XMarkIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        {studio.error && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-surface-raised p-3 text-sm">
            <span>{t(studio.error)}</span>
            <button type="button" className="shrink-0 rounded-md px-2 py-1.5 underline underline-offset-4 hover:bg-surface"
              onClick={studio.reload}>{t('retry')}</button>
          </div>
        )}
        {studio.selected ? (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-5">
            <div className="max-h-44 overflow-y-auto overscroll-contain md:max-h-[min(56vh,420px)]">
              {studio.jobs.map(job => {
                const Icon = job.kind === MediaKind.Image ? PhotoIcon : FilmIcon;
                return (
                  <button type="button" key={job.id} aria-pressed={studio.selected?.id === job.id}
                    onClick={() => studio.select(job.id)}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-surface-raised aria-pressed:bg-surface-raised">
                    <Icon className="h-5 w-5 shrink-0 text-secondary" aria-label={t(job.kind === MediaKind.Image ? 'mediaImage' : 'mediaVideo')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm" title={job.prompt}>{job.prompt}</span>
                      <span className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums text-secondary">
                        <time dateTime={new Date(job.createdAt).toISOString()}>{dateFormat.format(job.createdAt)}</time>
                        <span className={isPending(job) ? 'text-primary' : undefined}>{t(studioStatus[job.status])}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex min-h-64 min-w-0 flex-col gap-2 md:min-h-[min(56vh,420px)]">
              <StudioPreview job={studio.selected} busy={studio.busy} onCancel={id => void studio.cancel(id)} />
              <p className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-sm text-secondary">{studio.selected.prompt}</p>
            </div>
          </div>
        ) : !studio.error && (
          <p role="status" className="grid min-h-36 place-items-center rounded-xl bg-surface-raised px-5 text-center text-sm text-secondary">
            {t(studio.loading ? 'loading' : 'studioEmpty')}
          </p>
        )}
      </section>
    </Modal>
  );
}
