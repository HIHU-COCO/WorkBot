import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// GitHub supplies GITHUB_SHA on every workflow. The public Windows packaging
// step alone explicitly opts into update notices with WORKBOT_UPDATE_RUN.
export function workBotUpdateBuild(env) {
  const { WORKBOT_UPDATE_RUN: run, GITHUB_SHA: sha } = env;
  if (!run) return null;
  const build = Number(run);
  if (!/^[1-9]\d*$/.test(run) || !Number.isSafeInteger(build) ||
      typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('Invalid WorkBot Windows release identity');
  }
  return { build, sha };
}

export function workBotUpdateManifest(identity, version, asset, now = new Date()) {
  if (!Number.isSafeInteger(identity?.build) || identity.build < 1 ||
      typeof identity.sha !== 'string' || !/^[0-9a-f]{40}$/.test(identity.sha) ||
      typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) {
    throw new Error('Missing WorkBot release identity or invalid version');
  }
  if (typeof asset?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > 1024 ** 3) {
    throw new Error('Invalid WorkBot Windows installer digest or size');
  }
  return {
    build: identity.build, sha: identity.sha, version, date: now.toISOString().slice(0, 10),
    sha256: asset.sha256, bytes: asset.bytes,
  };
}

export async function installerInfo(file) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  installerInfo('WorkBot-Setup-x64.exe').then(asset => {
    const manifest = workBotUpdateManifest(workBotUpdateBuild(process.env), version, asset);
    appendFileSync(process.env.GITHUB_OUTPUT, 'notice=' + JSON.stringify(manifest) + '\n');
  });
}
