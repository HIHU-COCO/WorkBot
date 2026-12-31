import {
  APP_UPDATE_URL_UNTRUSTED_ERROR,
  type AppUpdateInfo,
  type WorkBotUpdateAsset,
} from '../../shared/appUpdate/constants';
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

export const WORKBOT_ASSET_ORIGIN = 'https://release-assets.githubusercontent.com';
const WORKBOT_ASSET_PATH = '/github-production-release-asset/1517677071/';

function installerUrl(sha: string): string {
  return 'https://github.com/HIHU-COCO/WorkBot/releases/download/win-' + sha + '/WorkBot-Setup-x64.exe';
}

function validAsset(asset: WorkBotUpdateAsset): boolean {
  return typeof asset.sha === 'string' && /^[a-f0-9]{40}$/.test(asset.sha)
    && typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256)
    && Number.isSafeInteger(asset.bytes) && asset.bytes > 0 && asset.bytes <= 1024 ** 3;
}

export function isWorkBotInstaller(url: string, asset: WorkBotUpdateAsset): boolean {
  return validAsset(asset) && url === installerUrl(asset.sha);
}

// Node fetch exposes the Location on a manual redirect. Never forward a
// browser session, accept another repository's asset or persist the signed URL.
export async function fetchWorkBotInstaller(
  url: string,
  asset: WorkBotUpdateAsset,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<{ response: Response; finalOrigin: string }> {
  if (!isWorkBotInstaller(url, asset)) throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
  const init: RequestInit = { signal, credentials: 'omit', cache: 'no-store' };
  // Always construct the HTTPS request from the validated commit, even when
  // the caller supplied an equivalent string from a cached update.
  const response = await request(installerUrl(asset.sha), { ...init, redirect: 'manual' });
  if (response.status !== 302) {
    return { response, finalOrigin: 'https://github.com' };
  }
  await response.body?.cancel();
  const location = response.headers.get('location');
  if (!location || !URL.canParse(location)) throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
  const target = new URL(location);
  if (target.origin !== WORKBOT_ASSET_ORIGIN || target.username || target.password || target.hash
      || !target.pathname.startsWith(WORKBOT_ASSET_PATH)) {
    throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
  }
  return {
    response: await request(WORKBOT_ASSET_ORIGIN + target.pathname + target.search, { ...init, redirect: 'error' }),
    finalOrigin: target.origin,
  };
}

export async function checkWorkBotUpdate(
  installed: WorkBotBuild | null,
  fetchManifest: (url: string, init: RequestInit) => Promise<Response>,
): Promise<AppUpdateInfo | null> {
  if (!installed) return null;
  const response = await fetchManifest(WORKBOT_HOME_URL + 'workbot-update.json', {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('WorkBot update check failed (' + response.status + ')');
  const { build, sha, version, date, sha256, bytes } = await response.json();
  if (!Number.isSafeInteger(build) || build < 1 ||
      typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) ||
      typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid WorkBot update manifest');
  }
  // Several Windows releases can share the same package.json version.
  if (build <= installed.build || sha === installed.sha) return null;

  // Older releases only carried a notice. Never run an unverified package.
  const workBotAsset = sha256 === undefined && bytes === undefined ? undefined : { sha, sha256, bytes };
  if (workBotAsset && !validAsset(workBotAsset)) throw new Error('Invalid WorkBot release asset');
  return {
    installedBuild: installed.build,
    latestVersion: version + '.' + build,
    date,
    // The public feed contains no release notes or remote markup.
    changeLog: workBotAsset ? { zh: { title: '', content: [] }, en: { title: '', content: [] } } : {
      zh: { title: 'WorkBot Windows 版更新', content: ['请前往官网下载新版。'] },
      en: { title: 'WorkBot for Windows', content: ['Download the latest version from the WorkBot website.'] },
    },
    url: workBotAsset ? installerUrl(sha) : WORKBOT_HOME_URL,
    workBotAsset,
  };
}
