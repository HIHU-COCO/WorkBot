import { spawnSync } from 'child_process';
import { strFromU8, unzipSync } from 'fflate';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { expect, test } from 'vitest';

const python = process.platform === 'win32' ? 'python' : 'python3';
const script = resolve('SKILLs/docx/scripts/assemble_sections.py');
const hasPython = spawnSync(python, ['--version']).status === 0;

test.skipIf(!hasPython)('assembles saved Word sections in order and protects existing documents', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'workbot-word-'));
  const run = (output: string, ...parts: string[]) => spawnSync(python, [script, output, ...parts], { cwd });
  try {
    writeFileSync(join(cwd, 'intro.txt'), '\uFEFF# 中文标题\n## 第一章\n正文 & <说明>');
    writeFileSync(join(cwd, 'end.txt'), '## 第二章\n|项目|结果|\n|---|---|\n|验收|完成|');
    writeFileSync(join(cwd, 'empty.txt'), ' \n');
    expect(run('report.docx', 'intro.txt', 'end.txt').status).toBe(0);
    const original = readFileSync(join(cwd, 'report.docx'));
    const document = strFromU8(unzipSync(original)['word/document.xml']);
    expect(document).toMatch(/中文标题.*第一章.*正文 &amp; &lt;说明&gt;.*第二章.*<w:tbl>.*验收.*完成/s);
    expect(document).not.toContain('---');
    expect(run('report.docx', 'end.txt').status).not.toBe(0);
    expect(readFileSync(join(cwd, 'report.docx'))).toEqual(original);
    for (const invalid of ['missing.txt', 'empty.txt']) {
      expect(run('failed.docx', 'intro.txt', invalid).status).not.toBe(0);
      expect(() => readFileSync(join(cwd, 'failed.docx'))).toThrow(/ENOENT/);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
