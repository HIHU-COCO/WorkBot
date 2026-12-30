'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { parseTeamDeepseekConfig, TEAM_DEEPSEEK_FILENAME, TEAM_DEEPSEEK_MODEL_ID } = require('../src/shared/providers/teamDeepseek.ts');
const { readOpenAIChatStreamEvent, splitSseEvents } = require('../src/main/libs/sse.ts');
const { BuildEnv } = require('./build-env.cjs');

const root = fs.realpathSync(path.join(__dirname, '..'));

function teamResource() {
  if ([BuildEnv.WebInstaller, BuildEnv.ChannelBuild, BuildEnv.ReuseWebPackage]
    .some(name => /^(1|true)$/i.test(process.env[name]?.trim()))) {
    throw new Error('[TeamBuild] Only the private Windows offline installer is supported.');
  }
  const file = process.env.WORKBOT_TEAM_CONFIG;
  const outside = filePath => {
    const relative = path.relative(root, filePath);
    return relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
  };
  try {
    if (!file || !path.isAbsolute(file) || !outside(file)) throw new Error();
    const from = fs.realpathSync(file);
    if (!outside(from) || !fs.statSync(from).isFile()) throw new Error();
    const gateway = parseTeamDeepseekConfig(fs.readFileSync(from, 'utf8'));
    return { from, gateway };
  } catch {
    throw new Error('[TeamBuild] WORKBOT_TEAM_CONFIG must point to a valid external JSON file (absolute path, baseUrl and apiKey only).');
  }
}

function configureTeamBuild(config) {
  const { from } = teamResource();
  // Reject direct target, output and publishing overrides, including --win nsis-web.
  const offline = ['--win', '--x64', '--config', 'scripts/electron-builder-config.cjs', '--publish', 'never'];
  if (!isDeepStrictEqual(process.argv.slice(2), offline)) {
    throw new Error('[TeamBuild] Use npm run dist:win:team with publishing disabled.');
  }
  config.directories.output = path.join(root, '..', 'release-team');
  config.publish = null;
  // The regular signing hook uploads the full installer to a remote service.
  delete config.win.sign;
  config.win.extraResources.push({ from, to: TEAM_DEEPSEEK_FILENAME });
  config.nsis.artifactName = '${productName}-Setup-${arch}-${version}-team.${ext}';
  console.warn('[TeamBuild] The installer contains a recoverable API key. Distribute privately only.');
}

async function verifyGateway({ baseUrl, apiKey }) {
  if (/^http:/i.test(baseUrl)) console.warn('[TeamBuild] HTTP sends the API key and requests without encryption.');
  const endpoint = baseUrl.replace(/\/chat\/completions$/i, '') + '/chat/completions';
  let status;
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: TEAM_DEEPSEEK_MODEL_ID, stream: true, max_tokens: 256,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
    });
    status = response.status;
    if (response.ok) {
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        if (buffer.length > 1024 * 1024) break;
        const { events, rest } = splitSseEvents(buffer);
        buffer = rest;
        for (const event of events) {
          const delta = readOpenAIChatStreamEvent(event);
          if (delta.error || delta.done) throw new Error();
          if (delta.text?.trim()) return;
        }
      }
    }
  } catch {
    // Never echo request details, credentials or the gateway's error body.
  }
  throw new Error('[TeamBuild] No streamed model reply. Check gateway and key.' + (status ? ' HTTP ' + status : ''));
}

async function build() {
  // Verify access before downloading runtimes. Recheck the file when electron-builder runs.
  await verifyGateway(teamResource().gateway);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'dist:win', '--', '--publish', 'never'], {
    cwd: root,
    env: { ...process.env, WORKBOT_TEAM_BUILD: '1' },
    stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}

if (require.main === module) {
  build().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { configureTeamBuild };
