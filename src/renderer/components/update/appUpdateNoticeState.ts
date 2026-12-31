import {
  type AppUpdateActiveWorkloads,
  type AppUpdateRuntimeState,
  AppUpdateStatus,
} from '../../../shared/appUpdate/constants';

/** A manual check or a periodic re-check can re-emit Ready for the same download. */
export function nextWorkBotUpdatePrompt(state: AppUpdateRuntimeState, lastVersion: string | null): string | null {
  if (state.status !== AppUpdateStatus.Ready || !state.readyFilePath || !state.info?.workBotAsset
    || state.errorMessage || state.info.latestVersion === lastVersion) return null;
  return state.info.latestVersion;
}

export const UpdateInstallWarning = {
  Running: 'running',
  Unknown: 'unknown',
} as const;
export type UpdateInstallWarning = typeof UpdateInstallWarning[keyof typeof UpdateInstallWarning];

export async function getUpdateInstallWarning(
  localWorkRunning: boolean,
  getActiveWorkloads?: () => Promise<AppUpdateActiveWorkloads>,
): Promise<UpdateInstallWarning | null> {
  if (localWorkRunning) return UpdateInstallWarning.Running;
  try {
    const result = await getActiveWorkloads?.();
    if (result?.hasActiveWorkloads === false) return null;
    if (result?.hasActiveWorkloads === true) return UpdateInstallWarning.Running;
  } catch {
    console.warn('[AppUpdate] failed to query active workloads before install');
  }
  return UpdateInstallWarning.Unknown;
}

/**
 * Whether the sidebar card and header badge should surface the update at all.
 *
 * Downloads run silently: nothing is shown until the installer is verified and
 * ready, so the only visible states are "ready to restart", "needs a manual
 * download", "installing" and "the last attempt failed". A routine re-check
 * keeps a ready update visible so the card does not flicker on every poll.
 */
export const shouldShowAppUpdateNotice = (state: AppUpdateRuntimeState): boolean => {
  if (!state.info) return false;
  switch (state.status) {
    case AppUpdateStatus.Available:
    case AppUpdateStatus.Ready:
    case AppUpdateStatus.Installing:
    case AppUpdateStatus.Error:
      return true;
    case AppUpdateStatus.Checking:
      return state.readyFilePath != null;
    default:
      return false;
  }
};

/**
 * A verified installer is on disk. Still true during a routine re-check, which
 * keeps the installer but cannot launch it until the check settles.
 */
export const isAppUpdateReadyToInstall = (state: AppUpdateRuntimeState): boolean => (
  state.readyFilePath != null
  && (state.status === AppUpdateStatus.Ready || state.status === AppUpdateStatus.Checking)
);
