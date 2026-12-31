import { createPublicKey, verify } from 'node:crypto';

import {
  APP_UPDATE_URL_UNTRUSTED_ERROR,
  type AppUpdateInfo,
  type WorkBotUpdateAsset,
} from '../../shared/appUpdate/constants';
import { WORKBOT_HOME_URL } from '../../shared/workbot/links';

interface WorkBotBuild {
  build: number;
  sha: string;
  publicKey?: string;
  origin?: string;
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

function portalBase(installed: WorkBotBuild): string {
  const match = /^https:\/\/([a-z0-9.-]+(?:\/workbot)?)$/.exec(installed.origin ?? '');
  if (!match || !installed.publicKey) throw new Error('Incomplete WorkBot portal update configuration');
  return 'https://' + match[1];
}

function downloadUrl(asset: WorkBotUpdateAsset, installed: WorkBotBuild | null): string {
  if (installed?.publicKey !== undefined || installed?.origin !== undefined) {
    if (!asset.portalVersion || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(asset.portalVersion)) {
      throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
    }
    return portalBase(installed) + '/releases/' + asset.portalVersion + '/WorkBot-Setup-x64.exe';
  }
  if (asset.portalVersion !== undefined) throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
  return installerUrl(asset.sha);
}

export function isWorkBotInstaller(url: string, asset: WorkBotUpdateAsset, installed = installedWorkBotBuild): boolean {
  try {
    return validAsset(asset) && url === downloadUrl(asset, installed);
  } catch {
    return false;
  }
}

// Node fetch exposes the Location on a manual redirect. Never forward a
// browser session, accept another repository's asset or persist the signed URL.
export async function fetchWorkBotInstaller(
  url: string,
  asset: WorkBotUpdateAsset,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  installed = installedWorkBotBuild,
): Promise<{ response: Response; finalOrigin: string }> {
  if (!isWorkBotInstaller(url, asset, installed)) throw new Error(APP_UPDATE_URL_UNTRUSTED_ERROR);
  const init: RequestInit = { signal, credentials: 'omit', cache: 'no-store' };
  if (asset.portalVersion) {
    const endpoint = downloadUrl(asset, installed);
    return {
      response: await request(endpoint, { ...init, redirect: 'error' }),
      finalOrigin: new URL(endpoint).origin,
    };
  }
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

const INVALID_NOTICE = 'Invalid WorkBot update manifest';

async function readManifest(response: Response) {
  const limit = 16 * 1024;
  if (!response.ok) throw new Error('WorkBot update check failed (' + response.status + ')');
  if (response.redirected || !response.body || Number(response.headers.get('content-length')) > limit) {
    throw new Error(INVALID_NOTICE);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error(INVALID_NOTICE);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function releaseNotes(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 8
      || value.some(line => typeof line !== 'string' || !line.trim() || line.length > 180)) {
    throw new Error(INVALID_NOTICE);
  }
  return value;
}

function signedRelease(installed: WorkBotBuild, windows: {
  version?: string; bytes?: number; update?: { payload?: string; signature?: string };
} | null) {
  const { payload, signature } = windows?.update ?? {};
  if (!installed.publicKey || typeof payload !== 'string' || typeof signature !== 'string'
      || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw new Error(INVALID_NOTICE);
  const key = createPublicKey({ key: Buffer.from(installed.publicKey, 'base64'), type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519'
      || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) throw new Error(INVALID_NOTICE);
  const data = JSON.parse(payload);
  if (!windows || data.channel !== 'workbot.windows.x64.v1' || data.origin !== installed.origin
      || data.version !== windows.version || data.bytes !== windows.bytes) throw new Error(INVALID_NOTICE);
  return data;
}

export async function checkWorkBotUpdate(
  installed: WorkBotBuild | null,
  fetchManifest: (url: string, init: RequestInit) => Promise<Response>,
): Promise<AppUpdateInfo | null> {
  if (!installed) return null;
  // A pinned portal build must never fall back to an unsigned Pages release.
  const portal = installed.origin !== undefined || installed.publicKey !== undefined;
  const endpoint = portal ? portalBase(installed) + '/releases/windows.json' : WORKBOT_HOME_URL + 'workbot-update.json';
  const response = await fetchManifest(endpoint, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  const manifest = await readManifest(response);
  const { build, sha, version, date, sha256, bytes, notes } = portal ? signedRelease(installed, manifest.windows) : manifest;
  if (!Number.isSafeInteger(build) || build < 1 ||
      typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) ||
      typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error(INVALID_NOTICE);
  }
  if (portal) {
    const workBotAsset = { sha, sha256, bytes, portalVersion: version };
    if (!validAsset(workBotAsset)) throw new Error(INVALID_NOTICE);
    const changeLog = {
      zh: { title: '', content: releaseNotes(notes?.zh) },
      en: { title: '', content: releaseNotes(notes?.en) },
    };
    if (build <= installed.build) return null;
    return {
      installedBuild: installed.build,
      latestVersion: version + '.' + build,
      date, changeLog, workBotAsset,
      url: downloadUrl(workBotAsset, installed),
    };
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
