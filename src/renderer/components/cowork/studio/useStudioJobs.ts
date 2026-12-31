import {
  MediaKind, MediaRatio, MediaStatus, WorkBotMediaError, type WorkBotMediaInput,
  type WorkBotMediaJob, type WorkBotMediaList, type WorkBotMediaResult,
} from '@shared/workbotMedia';
import { useEffect, useRef, useState } from 'react';

const pollInterval = 3000;
type Draft = Pick<WorkBotMediaInput, 'ratio' | 'prompt'>;

export const studioStatus = {
  [MediaStatus.Queued]: 'studioQueued',
  [MediaStatus.Running]: 'studioRunning',
  [MediaStatus.Succeeded]: 'studioDone',
  [MediaStatus.Failed]: 'studioFailed',
  [MediaStatus.Cancelled]: 'studioCancelled',
};

export const studioError = {
  [WorkBotMediaError.Auth]: 'studioSignIn',
  [WorkBotMediaError.Invalid]: 'studioInvalid',
  [WorkBotMediaError.Missing]: 'studioMissing',
  [WorkBotMediaError.Busy]: 'studioBusy',
  [WorkBotMediaError.Rate]: 'wbRetryLater',
  [WorkBotMediaError.Unavailable]: 'studioUnavailable',
  [WorkBotMediaError.Cancelled]: 'studioCancelled',
};

export function isPending(job: WorkBotMediaJob) {
  return job.status === MediaStatus.Queued || job.status === MediaStatus.Running;
}

export async function studioRequest<T>(makeRequest: () => Promise<WorkBotMediaResult<T>>): Promise<WorkBotMediaResult<T>> {
  try {
    return await makeRequest();
  } catch {
    return { ok: false, error: WorkBotMediaError.Unavailable };
  }
}

export function useStudioJobs(kind: MediaKind) {
  const [catalog, setCatalog] = useState<WorkBotMediaList>();
  const [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const lastRequest = useRef<WorkBotMediaInput>();
  const jobs = catalog?.jobs.filter(job => job.kind === kind) ?? [];
  const selected = jobs.find(job => job.id === selectedId) ?? jobs[0];
  const enabled = kind === MediaKind.Image ? catalog?.images : catalog?.videos;
  const prompt = draft?.prompt ?? selected?.prompt ?? '';
  const ratio = draft?.ratio ?? selected?.ratio ?? (kind === MediaKind.Image ? MediaRatio.Square : MediaRatio.Landscape);
  const pending = jobs.some(isPending);

  useEffect(() => {
    if (busy) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const result = await studioRequest(() => window.electron.workbotMedia.list());
      if (!current || locked.current) return;
      if (result.ok) {
        setCatalog(result);
        setLoadError(undefined);
      } else {
        setLoadError(studioError[result.error]);
        if (result.error === WorkBotMediaError.Auth) {
          setCatalog(undefined);
          return;
        }
      }
      if (result.ok ? result.jobs.some(job => job.kind === kind && isPending(job)) : pending) {
        timer = setTimeout(load, pollInterval);
      }
    };
    void load();
    return () => { current = false; clearTimeout(timer); };
  }, [kind, revision, busy, pending]);

  const update = (changes: Partial<Draft>) => {
    setActionError(undefined);
    setDraft({ prompt, ratio, ...changes });
  };

  const select = (job: WorkBotMediaJob) => {
    setSelectedId(job.id);
    update({ prompt: job.prompt, ratio: job.ratio });
  };

  const canCreate = !!enabled && !busy && !pending && !!prompt.trim();
  const submit = async (cancelId?: string) => {
    if (locked.current || (!cancelId && !canCreate)) return;
    locked.current = true;
    setBusy(true);
    setActionError(undefined);
    try {
      const result = await studioRequest(() => {
        if (cancelId) return window.electron.workbotMedia.cancel(cancelId);
        // Retry an ambiguous IPC result with the same request ID, never a second job.
        const prior = lastRequest.current;
        if (!prior || prior.prompt !== prompt.trim() || prior.ratio !== ratio) {
          lastRequest.current = { kind, ratio, prompt: prompt.trim(), requestId: crypto.randomUUID() };
        }
        return window.electron.workbotMedia.create(lastRequest.current!);
      });
      if (!result.ok) {
        setActionError(studioError[result.error]);
        return;
      }
      lastRequest.current = undefined;
      const { job } = result;
      setCatalog(previous => previous && { ...previous, jobs: [job, ...previous.jobs.filter(item => item.id !== job.id)] });
      setSelectedId(job.id);
    } finally {
      locked.current = false;
      setBusy(false);
      setRevision(value => value + 1);
    }
  };
  return {
    jobs, selected, select, prompt, ratio, update, busy, canCreate, submit,
    loading: !catalog && !loadError, disabled: enabled === false, loadError, actionError,
    reload: () => { setLoadError(undefined); setRevision(value => value + 1); },
  };
}
