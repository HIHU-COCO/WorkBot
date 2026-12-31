import { ArrowPathIcon, FilmIcon, PhotoIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { MediaKind, MediaRatio, MediaStatus } from '@shared/workbotMedia';
import { useEffect, useId, useRef } from 'react';

import { i18nService } from '../../../services/i18n';
import Modal from '../../common/Modal';
import StudioPreview from './StudioPreview';
import { isPending, studioStatus, useStudioJobs } from './useStudioJobs';

const t = (key: string) => i18nService.t(key);
const maxPrompt = 1200;
const ratios = [
  { value: MediaRatio.Square, title: 'studioSquare', shape: 'h-3.5 w-3.5' },
  { value: MediaRatio.Landscape, title: 'studioLandscape', shape: 'h-3 w-[18px]' },
  { value: MediaRatio.Portrait, title: 'studioPortrait', shape: 'h-[18px] w-3' },
];
const iconButton = 'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-secondary hover:bg-surface-raised hover:text-foreground';

export default function WorkBotMediaStudio({ kind, onClose }: { kind: MediaKind; onClose: () => void }) {
  const image = kind === MediaKind.Image;
  const Icon = image ? PhotoIcon : FilmIcon;
  const titleId = useId();
  const inputId = useId();
  const dialog = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const studio = useStudioJobs(kind);
  const dateFormat = new Intl.DateTimeFormat(i18nService.getLanguage(), {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  useEffect(() => {
    const trigger = document.activeElement;
    input.current?.focus();
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <Modal onClose={onClose} onEscape={onClose}
      overlayClassName="fixed inset-0 z-[10050] modal-backdrop flex items-center justify-center p-3 sm:p-6"
      className="w-full max-w-[820px]">
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="max-h-[90vh] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-background p-4 text-foreground shadow-modal sm:p-6 [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-[-2px] [&_button:focus-visible]:outline-primary"
        onKeyDown={event => {
          if (event.key === 'Escape') return;
          event.stopPropagation();
          if (event.target === input.current && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void studio.submit();
          }
          if (event.key !== 'Tab') return;
          const items = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, video[controls]');
          if (!items?.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }}>
        <header className="mb-5 flex items-center gap-2.5">
          <Icon className="h-5 w-5" aria-hidden="true" />
          <h2 id={titleId} className="text-sm font-semibold min-[360px]:text-base">{t(image ? 'studioImage' : 'studioVideo')}</h2>
          <span className="rounded-md bg-surface-raised px-2 py-1 text-xs text-secondary">{t(image ? 'studioImageModel' : 'studioVideoModel')}</span>
          <button className={iconButton + ' -mr-1.5 ml-auto'} type="button" onClick={onClose} aria-label={t('close')}>
            <XMarkIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
          <form className="m-0 flex min-w-0 flex-col gap-4" onSubmit={event => {
            event.preventDefault();
            event.stopPropagation();
            void studio.submit();
          }}>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label htmlFor={inputId} className="text-sm font-medium">{t('studioPrompt')}</label>
                <span className="text-xs tabular-nums text-secondary">{Array.from(studio.prompt).length} / {maxPrompt}</span>
              </div>
              {/* HTML counts UTF-16 units, while the workstation counts Unicode code points. */}
              <textarea id={inputId} ref={input} name="prompt" rows={5} required maxLength={maxPrompt * 2}
                autoComplete="off" placeholder={t(image ? 'studioImageHint' : 'studioVideoHint')}
                className="block min-h-24 w-full resize-y rounded-xl border border-border bg-surface p-3 text-sm leading-relaxed text-foreground placeholder:text-secondary focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                value={studio.prompt} onChange={event => studio.update({ prompt: Array.from(event.target.value).slice(0, maxPrompt).join('') })} />
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('studioRatio')}</legend>
              <div className="flex gap-2">
                {ratios.filter(item => image || item.value !== MediaRatio.Square).map(item => (
                  <button key={item.value} type="button" aria-pressed={item.value === studio.ratio}
                    onClick={() => studio.update({ ratio: item.value })}
                    className={`flex min-h-11 flex-1 flex-wrap items-center justify-center gap-1.5 rounded-lg border px-1.5 py-1.5 text-xs font-medium ${image ? 'max-[410px]:flex-col md:max-[830px]:flex-col' : ''} ${item.value === studio.ratio
                      ? 'border-foreground bg-surface-raised text-foreground'
                      : 'border-border bg-surface text-secondary hover:bg-surface-raised hover:text-foreground'}`}>
                    <span aria-hidden="true" className={`shrink-0 rounded-[3px] border-[1.5px] border-current ${item.shape}`} />
                    {t(item.title)}
                  </button>
                ))}
              </div>
            </fieldset>
            {(studio.loadError || studio.disabled) && (
              <div role="alert" className="flex items-center justify-between gap-3 text-xs leading-relaxed text-secondary">
                <span>{t(studio.loadError ?? (image ? 'studioImageDisabled' : 'studioVideoDisabled'))}</span>
                <button type="button" className="shrink-0 rounded-md px-2 py-1.5 text-foreground underline underline-offset-4 hover:bg-surface-raised"
                  onClick={studio.reload}>{t('retry')}</button>
              </div>
            )}
            {studio.actionError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t(studio.actionError)}</p>}
            <button type="submit" disabled={!studio.canCreate} aria-busy={studio.busy || studio.loading}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              className="mt-auto flex min-h-11 items-center justify-center gap-2 rounded-xl bg-action px-4 text-sm font-medium text-action-foreground transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45">
              {studio.busy || studio.loading ? <ArrowPathIcon className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                : <SparklesIcon className="h-4 w-4" aria-hidden="true" />}
              {t(studio.busy || studio.loading ? 'loading' : image ? 'studioCreateImage' : 'studioCreateVideo')}
            </button>
          </form>
          <StudioPreview kind={kind} job={studio.selected} busy={studio.busy} onCancel={id => void studio.submit(id)} />
        </div>
        {studio.jobs.length > 0 && (
          <section className="mt-5 border-t border-border pt-3">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-sm font-medium">{t('studioRecent')}</h3>
              <button type="button" className={iconButton} onClick={studio.reload} aria-label={t('studioRefresh')}>
                <ArrowPathIcon className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="max-h-36 overflow-y-auto overscroll-contain">
              {studio.jobs.map(job => (
                <button type="button" key={job.id} aria-pressed={studio.selected?.id === job.id} onClick={() => studio.select(job)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-surface-raised aria-pressed:bg-surface-raised sm:gap-3 sm:px-3">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${isPending(job) ? 'bg-primary'
                    : job.status === MediaStatus.Succeeded ? 'bg-emerald-500' : job.status === MediaStatus.Failed ? 'bg-red-500' : 'bg-secondary'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate" title={job.prompt}>{job.prompt}</span>
                  <span className="shrink-0 text-xs text-secondary">{t(studioStatus[job.status])}</span>
                  <time className="hidden text-xs tabular-nums text-secondary sm:block" dateTime={new Date(job.createdAt).toISOString()}>
                    {dateFormat.format(job.createdAt)}
                  </time>
                </button>
              ))}
            </div>
          </section>
        )}
      </section>
    </Modal>
  );
}
