import {
  ArrowDownTrayIcon, ArrowPathIcon, CheckIcon, ClockIcon, ExclamationCircleIcon, FilmIcon, PhotoIcon,
} from '@heroicons/react/24/outline';
import { MediaKind, MediaStatus, WorkBotMediaError, type WorkBotMediaJob } from '@shared/workbotMedia';
import { useEffect, useState } from 'react';

import { i18nService } from '../../../services/i18n';
import { isPending, studioError, studioRequest, studioStatus } from './useStudioJobs';

const t = (key: string) => i18nService.t(key);
const actionClass = 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-raised disabled:opacity-50';

function Result({ job }: { job: WorkBotMediaJob }) {
  const [source, setSource] = useState<string>();
  const [previewFailed, setPreviewFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const video = job.kind === MediaKind.Video;

  useEffect(() => {
    let current = true;
    void studioRequest(() => window.electron.workbotMedia.preview(job.id)).then(result => {
      if (!current) return;
      if (result.ok && result.dataUrl.startsWith(video ? 'data:video/mp4;base64,' : 'data:image/png;base64,')) {
        setSource(result.dataUrl);
      } else {
        setPreviewFailed(true);
      }
    });
    return () => { current = false; };
  }, [job.id, video, revision]);

  const save = async () => {
    setSaving(true);
    setError(undefined);
    setSaved(false);
    const result = await studioRequest(() => window.electron.workbotMedia.save(job.id));
    setSaving(false);
    if (result.ok) setSaved(true);
    else if (result.error !== WorkBotMediaError.Cancelled) {
      setError(result.error === WorkBotMediaError.Invalid ? 'studioSaveFailed' : studioError[result.error]);
    }
  };

  return (
    <>
      <div className="relative flex min-h-52 flex-1 items-center justify-center overflow-hidden">
        {previewFailed ? (
          <div className="grid justify-items-center gap-2 text-sm text-secondary">
            <p role="alert">{t('studioPreviewFailed')}</p>
            <button type="button" className={actionClass} onClick={() => {
              setSource(undefined);
              setPreviewFailed(false);
              setRevision(value => value + 1);
            }}>{t('retry')}</button>
          </div>
        ) : !source ? <span role="status" className="text-sm text-secondary">{t('loading')}</span> : video ? (
          <video controls playsInline preload="metadata" aria-label={job.prompt} src={source}
            className="absolute inset-0 h-full w-full object-contain" onError={() => setPreviewFailed(true)} />
        ) : (
          <img alt={job.prompt} src={source} className="absolute inset-0 h-full w-full object-contain"
            onError={() => setPreviewFailed(true)} />
        )}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border bg-surface px-3 py-2">
        {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t(error)}</p> : (
          <span role="status" className="flex items-center gap-1 text-xs text-secondary">
            <CheckIcon className="h-4 w-4" aria-hidden="true" />{t(saved ? 'studioSaved' : 'studioDone')}
          </span>
        )}
        <button type="button" className={actionClass + ' shrink-0'} disabled={saving} onClick={() => void save()}>
          <ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />{t(saving ? 'studioSaving' : 'save')}
        </button>
      </div>
    </>
  );
}

export default function StudioPreview({ kind, job, busy, onCancel }: {
  kind: MediaKind;
  job?: WorkBotMediaJob;
  busy: boolean;
  onCancel: (id: string) => void;
}) {
  const running = job?.status === MediaStatus.Running;
  const pending = !!job && isPending(job);
  const Icon = running ? ArrowPathIcon : pending ? ClockIcon : job?.status === MediaStatus.Failed
    ? ExclamationCircleIcon : kind === MediaKind.Image ? PhotoIcon : FilmIcon;
  return (
    <div className="flex min-h-56 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-raised">
      {job?.status === MediaStatus.Succeeded ? <Result key={job.id} job={job} /> : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center text-secondary">
          <div className="grid h-14 w-14 place-items-center rounded-2xl border border-border bg-surface shadow-sm">
            <Icon aria-hidden="true" className={`h-7 w-7 ${running ? 'motion-safe:animate-spin' : ''}`} />
          </div>
          <div role="status" className="text-sm font-medium">
            {t(job ? studioStatus[job.status] : 'studioPreview')}
            {pending && <p className="mt-1 text-xs font-normal">{t('studioBackground')}</p>}
          </div>
          {pending && job && (
            <>
              {job.progress !== undefined && (
                <div className="flex w-4/5 items-center gap-2 text-xs tabular-nums">
                  <progress aria-label={t(studioStatus[job.status])} max={100} value={job.progress}
                    className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full accent-[var(--lobster-primary)]" />
                  {job.progress}%
                </div>
              )}
              <button type="button" disabled={busy} className={actionClass} onClick={() => onCancel(job.id)}>
                {t('studioCancel')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
