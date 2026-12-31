import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, test, vi } from 'vitest';

import { dsh } from '../package.json';

const require = createRequire(import.meta.url);
const patch = require(path.resolve('scripts/dsh-patches', dsh.version, '32-pwsh-diagnostics.cjs'));
const target = 'node_modules/@deepseek-ai/dsh-tool-pwsh/lib/index.js';
const original = `
async function run(ctx, spec, exec, standingPolicy, attached, result) {
  if (attached !== void 0) return waitOnJob(jobs, attached, exec, spec);
  return canonicalPwshResult(result, spec.workdir);
}
const description = pwshDescription(escalationModes.length > 0);
`;
function patched() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsh-diagnostics-'));
  const file = path.join(dir, target);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, original);
    patch.apply(dir);
    const source = fs.readFileSync(file, 'utf8');
    patch.apply(dir);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    for (const bad of [original + original, 'changed upstream']) {
      fs.writeFileSync(file, bad);
      expect(() => patch.apply(dir)).toThrow(/PowerShell/);
    }
    return source;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const source = patched();
const stream = (text = '') => ({ text, truncated: false });
const failure = { kind: 'foreground', exitCode: 1, stdout: stream(), stderr: stream(), signal: null };
const command = "Write-Output 'private'\n'x' | Select-String -Pattern 'data'\\.style|q'";
const standingPolicy = { mode: 'workspace-write' };
const controller = new AbortController();

type Probe = { command: string; stdin: Uint8Array; sandboxPolicy: unknown; signal: AbortSignal; timeoutMs: number };
function fixture(output: (request: Probe) => string, platform = 'win32') {
  const execute = vi.fn(async (spec: Probe) => ({
    result: async () => ({ exitCode: 0, stdout: stream(output(spec)) }),
  }));
  const ctx = { shell: { resolve: (spec: Probe) => spec, execute } };
  const { run, description } = runInNewContext(source + '\n({run, description})', {
    process: { platform }, Buffer, jobs: {}, escalationModes: [], pwshDescription: () => 'Original.',
    waitOnJob: async (_: unknown, attached: unknown) => attached,
    canonicalPwshResult: (value: unknown) => value,
  });
  const invoke = (value: unknown, job = false, text = command) => run(
    ctx, { command: text, workdir: 'work', sandboxPolicy: { mode: 'danger-full-access' } },
    { signal: controller.signal }, standingPolicy, job ? value : undefined, value,
  );
  return { invoke, execute, description };
}

describe('PowerShell no-output diagnostics', () => {
  test.each([true, false])('uses static parsing only, without reusing one-shot approval (job=%s)', async job => {
    const { invoke, execute, description } = fixture(() => 'TerminatorExpectedAtEndOfString 2 41\r\n');
    const result = await invoke(failure, job);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.text).toMatch(/TerminatorExpectedAtEndOfString.*line 2.*column 41/);
    expect(result.stderr.text).not.toContain('private');
    expect(description).toContain('-SimpleMatch');
    expect(execute).toHaveBeenCalledOnce();
    const request = execute.mock.calls[0][0];
    expect(request.sandboxPolicy).toEqual(standingPolicy);
    expect(request.signal).toBe(controller.signal);
    expect(request.timeoutMs).toBeLessThanOrEqual(5000);
    expect(request.command).toContain('::ParseInput');
    expect(request.command).not.toContain('private');
    expect(Buffer.from(request.stdin).toString()).toBe(command);
    expect(failure.stderr.text).toBe('');
  });

  test('does not probe completed, interrupted, denied or non-Windows calls, or replace existing output', async () => {
    const { invoke, execute } = fixture(() => '');
    for (const change of [
      { exitCode: 0 }, { exitCode: 2 }, { kind: 'promoted' }, { kind: 'background' }, { aborted: true },
      { stopped: 'cancelled' }, { signal: 'SIGTERM' }, { timedOut: true }, { stdout: stream('text') },
      { stderr: stream('existing error') }, { sandbox: { denied: true } }, { sandbox: { runnerFailed: true } },
    ]) {
      const value = { ...failure, ...change };
      expect(await invoke(value)).toBe(value);
    }
    expect(execute).not.toHaveBeenCalled();
    expect(await fixture(() => '', 'linux').invoke(failure)).toBe(failure);
  });

  test('parse success, invalid diagnostics and probe failures never invent a syntax error', async () => {
    for (const read of [() => '', () => 'unsafe diagnostic', () => { throw new Error('unavailable'); }]) {
      const { invoke, execute } = fixture(read);
      const value = await invoke(failure, false, 'exit 1');
      expect(value.exitCode).toBe(1);
      expect(value.stderr.text).not.toMatch(/ParserError|unsafe diagnostic/);
      expect(execute).toHaveBeenCalledOnce();
    }
  });

  const shells = ['powershell.exe'];
  if (process.platform === 'win32' && spawnSync('where.exe', ['pwsh.exe'], { windowsHide: true }).status === 0) {
    shells.push('pwsh.exe');
  }
  test.skipIf(process.platform !== 'win32').each(shells)('%s recognizes incomplete quotes and leaves valid commands alone', async shell => {
    const { invoke } = fixture(spec => {
      const p = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', spec.command], {
        input: spec.stdin, windowsHide: true, encoding: 'utf8', timeout: 10000,
      });
      return p.stdout;
    });
    expect((await invoke(failure)).stderr.text).toMatch(/TerminatorExpectedAtEndOfString.*line 2/);
    expect((await invoke(failure, false, "Write-Output 'it''s valid'; exit 1")).stderr.text).not.toMatch(/ParserError/);
  }, 30000);
});
