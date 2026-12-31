import { createHash, createPublicKey } from 'node:crypto';
import { appendFileSync, createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { publicAccountOrigin } from './workbot-account-origin.mjs';

// GitHub supplies GITHUB_SHA on every workflow. The public Windows packaging
// step alone explicitly opts into update notices with WORKBOT_UPDATE_RUN.
export function workBotUpdateBuild(env) {
  const { WORKBOT_UPDATE_RUN: run, GITHUB_SHA: sha, WORKBOT_UPDATE_PUBLIC_KEY: publicKey } = env;
  if (!run && publicKey === undefined) return null;
  const build = Number(run);
  if (!/^[1-9]\d*$/.test(run) || !Number.isSafeInteger(build) ||
      typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('Invalid WorkBot Windows release identity');
  }
  if (publicKey === undefined) return { build, sha };
  const origin = publicAccountOrigin(env.WORKBOT_PUBLIC_ACCOUNT_ORIGIN);
  if (!/^https:\/\/[a-z0-9.-]+(?:\/workbot)?$/.test(origin)) {
    throw new Error('Unsupported WorkBot portal update origin');
  }
  const invalidKey = 'Expected WORKBOT_UPDATE_PUBLIC_KEY to be a base64 Ed25519 SPKI public key';
  if (typeof publicKey !== 'string' || !/^[A-Za-z0-9+/]{59}=$/.test(publicKey)) throw new Error(invalidKey);
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519' ||
      key.export({ format: 'der', type: 'spki' }).toString('base64') !== publicKey) {
    throw new Error(invalidKey);
  }
  return { build, sha, origin, publicKey };
}

export function portalUpdateBuild(env) {
  const identity = workBotUpdateBuild(env);
  if (!identity?.publicKey) throw new Error('Portal builds require WORKBOT_UPDATE_PUBLIC_KEY');
  // The existing signed portal channel used a date-based build number.
  if (identity.build <= 2026123101) throw new Error('Portal build must exceed the previous signed build');
  return identity;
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

async function recordInstaller() {
  const portal = process.argv[2] === '--portal';
  if (process.argv[2] === '--check-portal') {
    portalUpdateBuild(process.env);
    return;
  }
  const identity = portal ? portalUpdateBuild(process.env) : workBotUpdateBuild(process.env);
  if (portal) {
    const { extractFile } = await import('@electron/asar');
    const main = extractFile('release/win-unpacked/resources/app.asar', 'dist-electron/main.js');
    if (!main.includes(identity.publicKey) || !main.includes(identity.sha)) {
      throw new Error('The Windows package is missing the pinned portal update identity');
    }
  }
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const asset = await installerInfo('WorkBot-Setup-x64.exe');
  const manifest = workBotUpdateManifest(identity, version, asset);
  if (portal) {
    writeFileSync('workbot-update.json', JSON.stringify(manifest) + '\n');
  } else {
    appendFileSync(process.env.GITHUB_OUTPUT, 'notice=' + JSON.stringify(manifest) + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void recordInstaller();
}
