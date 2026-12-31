import { MediaStatus, WorkBotMediaError, type WorkBotMediaJob, type WorkBotMediaResult } from '@shared/workbotMedia';
import { useEffect, useRef, useState } from 'react';

const pollInterval = 3000;

export const studioStatus = {
  [MediaStatus.Queued]: 'studioQueued',
  [MediaStatus.Running]: 'studioRunning',
  [MediaStatus.Succeeded]: 'studioDone',
  [MediaStatus.Failed]: 'studioFailed',
  [MediaStatus.Cancelled]: 'studioCancelled',
};

export const studioError = {
  [WorkBotMediaError.Auth]: 'studioSignIn',
  [WorkBotMediaError.Invalid]: 'studioMissing',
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

export function useStudioJobs() {
  const [jobs, setJobs] = useState<WorkBotMediaJob[]>();
  const [selectedId, setSelectedId] = useState<string>();
  const [error, setError] = useState<string>();
  const [cancelError, setCancelError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const polling = useRef(false);
  const selected = jobs?.find(job => job.id === selectedId) ?? jobs?.[0];

  useEffect(() => {
    if (busy) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const result = await studioRequest(() => window.electron.workbotMedia.list());
      if (!current) return;
      if (result.ok) {
        setJobs(result.jobs);
        polling.current = result.jobs.some(isPending);
        setError(undefined);
      } else {
        setError(studioError[result.error]);
        if (result.error === WorkBotMediaError.Auth) {
          setJobs(undefined);
          return;
        }
      }
      if (polling.current) timer = setTimeout(load, pollInterval);
    };
    void load();
    return () => { current = false; clearTimeout(timer); };
  }, [revision, busy]);

  const cancel = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setCancelError(undefined);
    const result = await studioRequest(() => window.electron.workbotMedia.cancel(id));
    if (result.ok) setJobs(previous => previous?.map(job => job.id === id ? result.job : job));
    else setCancelError(studioError[result.error]);
    setBusy(false);
  };

  return {
    jobs: jobs ?? [], selected, select: setSelectedId, loading: !jobs && !error, busy, error: error ?? cancelError, cancel,
    reload: () => { setError(undefined); setCancelError(undefined); setRevision(value => value + 1); },
  };
}
