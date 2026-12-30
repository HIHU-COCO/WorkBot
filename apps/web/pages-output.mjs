import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const dir = 'dist-pages';
const html = readFileSync(dir + '/index.html', 'utf8');
assert.match(html, /src="\/WorkBot\/assets\//);
assert.deepEqual(readdirSync(dir).sort(), ['assets', 'index.html', 'mark.svg']);
// Only static content belongs on Pages. Fail on accidental server assets or private chunks.
for (const file of readdirSync(dir + '/assets')) {
  assert.match(file, /^[\w.-]+\.(css|js|svg|woff2)$/);
  assert.doesNotMatch(file, /^portal-/);
}
const docs = html.replace(
  '<title>WorkBot · 你的 AI 办公搭档</title>',
  '<title>帮助文档 · WorkBot</title>',
);
mkdirSync(dir + '/docs', { recursive: true });
writeFileSync(dir + '/docs/index.html', docs);
writeFileSync(dir + '/.nojekyll', '');
