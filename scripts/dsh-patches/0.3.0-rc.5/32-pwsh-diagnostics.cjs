'use strict';

const fs = require('node:fs');
const path = require('node:path');

// pwsh can exit 1 without printing the error for incomplete input. Parse the
// original text as data using the same shell, never as another command. Keep
// the standing sandbox instead of extending a one-shot approval to this probe.
async function diagnosePwshFailure(shell, spec, signal, standingPolicy, value) {
  if (process.platform !== 'win32' || value.kind !== 'foreground' || value.exitCode !== 1 ||
      value.signal || value.aborted || value.timedOut || value.stopped !== undefined || signal.aborted ||
      value.sandbox?.denied || value.sandbox?.runnerFailed ||
      value.stdout.text || value.stderr.text || value.stdout.truncated || value.stderr.truncated) return value;

  const command = [
    '$source = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8).ReadToEnd()',
    '$errorsFound = $null',
    '[void][System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$null, [ref]$errorsFound)',
    'if ($errorsFound.Count) { $e = $errorsFound[0]; [Console]::Out.Write(("{0} {1} {2}" -f $e.ErrorId, $e.Extent.StartLineNumber, $e.Extent.StartColumnNumber)) }',
  ].join('; ');
  let diagnostic = 'PowerShell exited with code 1 without output. This does not establish that a search had no matches. Check the command before retrying.';
  try {
    const request = shell.resolve({
      command, workdir: spec.workdir, signal, timeoutMs: 5000, stdoutMaxBytes: 256,
      stdin: Buffer.from(spec.command, 'utf8'),
      ...(standingPolicy ? { sandboxPolicy: standingPolicy } : {}),
    });
    const parsed = await (await shell.execute(request)).result();
    if (parsed.exitCode === 0 && !parsed.timedOut && !parsed.aborted && !parsed.stdout.truncated) {
      const match = /^([A-Za-z][A-Za-z0-9_]{0,96}) ([1-9]\d*) ([1-9]\d*)$/.exec(parsed.stdout.text.trim());
      if (match) {
        const [, id, line, column] = match;
        diagnostic = 'PowerShell ParserError ' + id + ' at line ' + line + ', column ' + column + '.';
        if (id === 'TerminatorExpectedAtEndOfString') {
          diagnostic += " Close the string. Inside single quotes, write a literal apostrophe as two single quotes ('').";
        }
      }
    }
  } catch {
    // A diagnostic cannot turn the original failure into a retry or escalation.
  }
  if (signal.aborted) return value;
  return { ...value, stderr: { ...value.stderr, text: diagnostic } };
}

module.exports = {
  description: 'diagnose incomplete Windows PowerShell input after a silent exit without rerunning the command',
  apply(root) {
    const file = path.join(root, 'node_modules/@deepseek-ai/dsh-tool-pwsh/lib/index.js');
    let source = fs.readFileSync(file, 'utf8');
    const helper = diagnosePwshFailure.toString();
    const guide = " On Windows, use Get-Content -LiteralPath with -Encoding UTF8 for UTF-8 files. For literal searches prefer Select-String -SimpleMatch -Pattern with an array of strings. Escape an apostrophe inside a single-quoted string by doubling it. Check ParserError diagnostics before retrying.";
    const diagnose = 'return diagnosePwshFailure(ctx.shell, spec, exec.signal, standingPolicy, ';
    const replacements = [
      ['return waitOnJob(jobs, attached, exec, spec);', diagnose + 'await waitOnJob(jobs, attached, exec, spec));'],
      ['return canonicalPwshResult(result, spec.workdir);', diagnose + 'canonicalPwshResult(result, spec.workdir));'],
      ['pwshDescription(escalationModes.length > 0)', 'pwshDescription(escalationModes.length > 0) + (process.platform === "win32" ? ' + JSON.stringify(guide) + ' : "")'],
    ];
    if (source.includes(helper) && replacements.every(([, after]) => source.includes(after))) return;
    if (source.includes('diagnosePwshFailure')) throw new Error('Unexpected PowerShell diagnostics patch state');
    for (const [before, after] of replacements) {
      if (source.split(before).length !== 2) throw new Error('Pinned PowerShell tool changed: ' + before);
      source = source.replace(before, () => after);
    }
    fs.writeFileSync(file, source + '\n' + helper + '\n');
  },
};
