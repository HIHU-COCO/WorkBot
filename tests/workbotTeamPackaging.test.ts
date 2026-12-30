import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterAll, expect, test } from 'vitest';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbot-team-test-'));
const file = path.join(dir, 'private.json');
const secret = 'fixture-secret-not-real';
const host = 'fixture.private.invalid';
const filename = 'workbot-team-deepseek.json';
const args = ['--win', '--x64', '--config', 'scripts/electron-builder-config.cjs', '--publish', 'never'];
const env = {
  ...process.env,
  WORKBOT_TEAM_BUILD: '1',
  WORKBOT_TEAM_CONFIG: file,
  LOBSTERAI_WEB_INSTALLER: '',
  LOBSTERAI_REUSE_NSIS_WEB_PACKAGE: '',
  LOBSTERAI_CHANNEL_BUILD: '',
  LOBSTERAI_BUILD_OUTPUT_DIR: '',
};

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function probe(overrides: NodeJS.ProcessEnv = {}, cli = args) {
  const script = `
    const c = require('./scripts/electron-builder-config.cjs');
    const team = platform => c[platform].extraResources.filter(r => r.to === '${filename}');
    console.log('RESULT=' + JSON.stringify({
      win: team('win'), mac: team('mac'), target: c.win.target, publish: c.publish, sign: c.win.sign ?? null,
      output: c.directories.output, name: c.nsis.artifactName,
    }));
  `;
  const run = spawnSync(process.execPath, ['-e', script, '--', 'electron-builder', ...cli], {
    encoding: 'utf8', env: { ...env, ...overrides },
  });
  const log = run.stdout + run.stderr;
  expect(log).not.toContain(host);
  expect(log).not.toContain(secret);
  const data = run.stdout.split('\n').find(line => line.startsWith('RESULT='));
  return { status: run.status, log, config: data && JSON.parse(data.slice(7)) };
}

test('ordinary builds ignore even an unreadable team config and keep normal output', () => {
  const run = probe({ WORKBOT_TEAM_BUILD: '', WORKBOT_TEAM_CONFIG: path.join(dir, 'missing.json') });
  expect(run.status, run.log).toBe(0);
  expect(run.config).toMatchObject({
    win: [], mac: [], output: 'release', sign: expect.stringContaining('win-sign.cjs'),
  });
});

test.each(['http', 'https'])('isolates the %s team resource in the offline Windows installer', protocol => {
  fs.writeFileSync(file, JSON.stringify({ baseUrl: protocol + '://' + host, apiKey: secret }));
  const run = probe({ LOBSTERAI_BUILD_OUTPUT_DIR: path.resolve('release') });
  expect(run.status, run.log).toBe(0);
  expect(run.config).toMatchObject({
    win: [{ from: fs.realpathSync(file), to: filename }], mac: [], target: ['nsis'], publish: null, sign: null,
    output: path.resolve('../release-team'), name: expect.stringContaining('-team.'),
  });
});

test('rejects missing and in-repository config paths', () => {
  for (const input of ['', 'private.json', path.resolve('package.json'), path.join(dir, 'missing.json')]) {
    const run = probe({ WORKBOT_TEAM_CONFIG: input });
    expect(run.status).not.toBe(0);
    expect(run.log).toContain('WORKBOT_TEAM_CONFIG');
  }
});

test('rejects invalid data without echoing fields or parser errors', () => {
  for (const raw of [
    '{"apiKey":"' + secret + '"',
    JSON.stringify({ apiKey: secret }),
    JSON.stringify({ baseUrl: 'https://' + host }),
    JSON.stringify({ baseUrl: 'https://' + host, apiKey: secret, extra: true }),
    ...['ftp://' + host, 'https://user@' + host, 'https://' + host + '?k=x', 'https://' + host + '#x']
      .map(baseUrl => JSON.stringify({ baseUrl, apiKey: secret })),
  ]) {
    fs.writeFileSync(file, raw);
    const run = probe();
    expect(run.status).not.toBe(0);
    expect(run.log).toContain('WORKBOT_TEAM_CONFIG');
  }
});

test('refuses public publishing, channel builds, non-Windows and web installers', () => {
  fs.writeFileSync(file, JSON.stringify({ baseUrl: 'https://' + host, apiKey: secret }));
  expect(probe({ LOBSTERAI_WEB_INSTALLER: '1' }).status).not.toBe(0);
  expect(probe({ LOBSTERAI_CHANNEL_BUILD: '1' }).status).not.toBe(0);
  expect(probe({}, ['--mac', '--publish', 'never']).status).not.toBe(0);
  expect(probe({}, ['--win', '--publish', 'always']).status).not.toBe(0);
  expect(probe({}, ['--win', 'nsis-web', '--publish', 'never']).status).not.toBe(0);
});

test('only a streamed reply from the configured model starts the offline build', async () => {
  const shim = path.join(dir, 'probe-npm.cjs');
  fs.writeFileSync(shim, "console.log(JSON.stringify([process.env.WORKBOT_TEAM_BUILD, ...process.argv.slice(2)]));");
  // Windows workers can inherit NPM_EXECPATH. With two casings spawn may choose
  // the real npm executable and start building an installer instead of the probe.
  const probeEnv = Object.fromEntries(Object.entries(env).filter(([key]) => key.toLowerCase() !== 'npm_execpath'));
  const run = () => promisify(execFile)(process.execPath, ['scripts/dist-win-team.cjs'], {
    env: { ...probeEnv, WORKBOT_TEAM_BUILD: '', npm_execpath: shim },
  });
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const call = JSON.parse(body);
    if (req.headers.authorization !== 'Bearer ' + secret || call.model !== 'deepseek-v4.1-flash' || !call.stream) {
      res.writeHead(401).end();
    } else if (req.url === '/v1/chat/completions') {
      res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
    } else if (req.url === '/unavailable/chat/completions') {
      res.writeHead(503).end(secret);
    } else {
      res.end('data: {"error":{"message":"' + secret + '"}}\n\n');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const prepare = (route: string) => fs.writeFileSync(file, JSON.stringify({
      baseUrl: 'http://127.0.0.1:' + address.port + route, apiKey: secret,
    }));
    for (const route of ['/unavailable', '/stream-error']) {
      prepare(route);
      await expect(run()).rejects.toMatchObject({
        stdout: '', stderr: expect.stringContaining('No streamed model reply'),
        message: expect.not.stringContaining(secret),
      });
    }
    prepare('/v1');
    const result = await run();
    expect(result.stderr).toContain('without encryption');
    expect(JSON.parse(result.stdout)).toEqual(['1', 'run', 'dist:win', '--', '--publish', 'never']);
  } finally {
    server.close();
  }
});
