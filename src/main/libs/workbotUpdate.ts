import type { AppUpdateInfo } from '../../shared/appUpdate/constants';
import { WORKBOT_HOME_URL } from '../../shared/workbot/links';

interface WorkBotBuild {
  build: number;
  sha: string;
}

// Only the public Windows build job stamps this bundle. Local builds have
// no published predecessor to compare against.
declare const __WORKBOT_UPDATE_BUILD__: WorkBotBuild | null;
export const installedWorkBotBuild = typeof __WORKBOT_UPDATE_BUILD__ === 'undefined'
  ? null : __WORKBOT_UPDATE_BUILD__;

export async function checkWorkBotUpdate(
  installed: WorkBotBuild | null,
  fetchManifest: (url: string, init: RequestInit) => Promise<Response>,
): Promise<AppUpdateInfo | null> {
  if (!installed) return null;
  const response = await fetchManifest(WORKBOT_HOME_URL + 'workbot-update.json', {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('WorkBot update check failed (' + response.status + ')');
  const { build, sha, version, date } = await response.json();
  if (!Number.isSafeInteger(build) || build < 1 ||
      typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) ||
      typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid WorkBot update manifest');
  }
  // Several Windows releases can share the same package.json version.
  if (build <= installed.build || sha === installed.sha) return null;

  // The feed cannot supply a URL, executable, or content displayed as markup.
  return {
    installedBuild: installed.build,
    latestVersion: version + '.' + build,
    date,
    changeLog: {
      zh: { title: 'WorkBot Windows 版更新', content: ['请前往官网下载新版。'] },
      en: { title: 'WorkBot for Windows', content: ['Download the latest version from the WorkBot website.'] },
    },
    url: WORKBOT_HOME_URL,
  };
}
