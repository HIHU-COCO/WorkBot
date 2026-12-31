import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { installerInfo, workBotUpdateBuild, workBotUpdateManifest } from './workbot-update-build.mjs';

const installer = 'WorkBot-Setup-x64.exe';
const notice = 'workbot-update.json';

function verifyAsset(release, name, actual) {
  const matches = release.assets.filter(asset => asset.name === name);
  if (matches.length !== 1 || matches[0].state !== 'uploaded' ||
      matches[0].digest !== 'sha256:' + actual.sha256 || matches[0].size !== actual.bytes) {
    throw new Error('WorkBot release asset does not match the public download');
  }
}

export function verifiedManifest({ run, candidate, release, download, sidecar, previous, created }) {
  if (candidate.sha !== run.sha || candidate.build !== run.build ||
      release.tag_name !== 'win-' + run.sha || release.draft !== false) {
    throw new Error('Unexpected WorkBot release identity');
  }
  verifyAsset(release, installer, download);
  if (sidecar) {
    verifyAsset(release, notice, {
      sha256: createHash('sha256').update(sidecar).digest('hex'), bytes: sidecar.length,
    });
  } else if (created || release.assets.some(asset => asset.name === notice)) {
    throw new Error('Missing WorkBot release manifest');
  }

  // A second dispatch for this commit can produce a different installer. Use the
  // build shipped with the original binary, even if the first Pages push failed.
  const original = sidecar ? JSON.parse(sidecar.toString('utf8')) : previous;
  if (original?.sha !== run.sha || original.version !== candidate.version || original.build > run.build) {
    throw new Error('Cannot identify the original WorkBot installer build');
  }
  const manifest = workBotUpdateManifest(original, original.version, download, new Date(original.date));
  const matches = value => value.build === manifest.build && value.date === manifest.date &&
    value.version === manifest.version && value.sha256 === manifest.sha256 && value.bytes === manifest.bytes;
  if ((created && !matches(candidate)) || (sidecar && !matches(original))) {
    throw new Error('WorkBot installer differs from the recorded build');
  }

  // Older Pages notices lack both integrity fields. Backfill only for the same
  // commit, retaining the original build and date and refusing changed binaries.
  if (previous?.sha === run.sha) {
    const legacy = !('sha256' in previous) && !('bytes' in previous);
    if (!matches(legacy ? { ...previous, ...download } : previous)) {
      throw new Error('Conflicting WorkBot manifest for the same commit');
    }
  } else if (previous && (!Number.isSafeInteger(previous.build) || previous.build >= manifest.build)) {
    throw new Error('Refusing to roll back the published WorkBot build');
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  const manifest = verifiedManifest({
    run: workBotUpdateBuild(process.env),
    candidate: readJson('installer/' + notice),
    release: readJson('release.json'),
    download: await installerInfo('public/' + installer),
    sidecar: existsSync('public/' + notice) ? readFileSync('public/' + notice) : null,
    previous: existsSync('published/' + notice) ? readJson('published/' + notice) : null,
    created: process.env.WORKBOT_CREATED === 'true',
  });
  writeFileSync('verified.json', JSON.stringify(manifest) + '\n');
}
