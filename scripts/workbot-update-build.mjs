import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// GitHub supplies GITHUB_SHA on every workflow. The public Windows packaging
// step alone explicitly opts into update notices with WORKBOT_UPDATE_RUN.
export function workBotUpdateBuild(env) {
  const { WORKBOT_UPDATE_RUN: run, GITHUB_SHA: sha } = env;
  if (!run) return null;
  const build = Number(run);
  if (!/^[1-9]\d*$/.test(run) || !Number.isSafeInteger(build) || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('Invalid WorkBot Windows release identity');
  }
  return { build, sha };
}

export function workBotUpdateManifest(identity, version, now = new Date()) {
  if (!identity || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Missing WorkBot release identity or invalid version');
  }
  return { build: identity.build, sha: identity.sha, version, date: now.toISOString().slice(0, 10) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const manifest = workBotUpdateManifest(workBotUpdateBuild(process.env), version);
  appendFileSync(process.env.GITHUB_OUTPUT, 'notice=' + JSON.stringify(manifest) + '\n');
}
