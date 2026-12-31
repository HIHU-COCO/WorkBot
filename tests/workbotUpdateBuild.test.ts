import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';
import { parse } from 'yaml';

import { workBotUpdateBuild, workBotUpdateManifest } from '../scripts/workbot-update-build.mjs';

const sha = '0123456789abcdef'.repeat(2) + '01234567';
const release = { WORKBOT_UPDATE_RUN: '145', GITHUB_SHA: sha };

test('only releases with an explicit run number get a build identity', () => {
  expect(workBotUpdateBuild({ GITHUB_SHA: sha, GITHUB_RUN_NUMBER: '145' })).toBeNull();
  expect(workBotUpdateBuild({ ...release, WORKBOT_UPDATE_RUN: '' })).toBeNull();
  expect(workBotUpdateBuild(release)).toEqual({ build: 145, sha });
});

test('rejects malformed or partial build identities', () => {
  for (const run of ['0', '1.5', '-3', '01', '1e3', '9007199254740992']) {
    expect(() => workBotUpdateBuild({ ...release, WORKBOT_UPDATE_RUN: run })).toThrow();
  }
  for (const hash of [undefined, sha.slice(1), sha.toUpperCase(), sha + '0']) {
    expect(() => workBotUpdateBuild({ ...release, GITHUB_SHA: hash })).toThrow();
  }
});

test('the notice carries only the release identity, package version and UTC day', () => {
  const build = workBotUpdateBuild({ ...release, WORKBOT_PUBLIC_ACCOUNT_ORIGIN: 'https://example.com' });
  expect(workBotUpdateManifest(build, '2026.12.25', new Date('2026-12-31T22:01:05-04:00')))
    .toEqual({ build: 145, sha, version: '2026.12.25', date: '2027-01-01' });
  expect(() => workBotUpdateManifest(null, '2026.12.25')).toThrow();
  expect(() => workBotUpdateManifest(build, '1.2.3\nother=1')).toThrow();
});

test('only the official Windows build opts in and the verified release publishes the notice', () => {
  const { windows, publish } = parse(readFileSync('.github/workflows/workbot-web.yml', 'utf8')).jobs;
  const build = windows.steps.find((s: { run?: string }) => s.run?.includes('npm run dist:win'));
  expect(build.env.WORKBOT_UPDATE_RUN).toContain(publish.if);
  expect(build.env.WORKBOT_UPDATE_RUN).toContain('github.run_number');
  const sync = publish.steps.find((s: { run?: string }) => s.run?.includes('push origin HEAD:gh-pages'));
  expect(sync.if).toBe("steps.release.outputs.ready == 'true'");
  expect(sync.run).toContain('workbot-update.json');
  expect(sync.run).toContain('.sha == $sha');
  expect(sync.run).toMatch(/git -C published add .*workbot-update\.json/);
});
