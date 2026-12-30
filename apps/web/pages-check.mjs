import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = process.env.WB_PUBLIC_URL
  ? null
  : await preview({
      mode: 'pages',
      base: '/WorkBot/',
      build: { outDir: 'dist-pages' },
      appType: 'mpa',
      preview: { host: '127.0.0.1', port: 0 },
    });
const base =
  process.env.WB_PUBLIC_URL || 'http://127.0.0.1:' + server.httpServer.address().port + '/WorkBot/';
const shots = '.local/public-shots';
const revision = process.env.VITE_WORKBOT_WINDOWS_REVISION;
const releaseRoot = 'https://github.com/HIHU-COCO/WorkBot/releases/download/';
if (revision) assert.match(revision, /^[0-9a-f]{40}$/);
mkdirSync(shots, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.WB_BROWSER });
  const page = await browser.newPage({ reducedMotion: 'reduce', locale: 'zh-CN' });
  const issues = [];
  page.setDefaultTimeout(12000);
  page.on('request', req => {
    if (req.method() !== 'GET' || !req.url().startsWith(base) || req.url().includes('/api/'))
      issues.push(req.url());
  });
  page.on('response', res => {
    if (res.status() >= 400) issues.push(res.status() + ' ' + res.url());
  });
  page.on('pageerror', e => issues.push(e.message));
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const check = async () => {
    const header = page.getByRole('banner');
    assert.equal(await header.locator('a[href^="https://github.com/"]').count(), 0);
    assert.equal(await header.locator('.lang').isVisible(), true);
    const menu = await header.locator('nav').boundingBox();
    assert.equal(Boolean(menu), page.viewportSize().width > 960);
    if (menu) {
      assert.ok(Math.abs(menu.x + menu.width / 2 - page.viewportSize().width / 2) < 1);
    }
    const { width, real, missing, broken } = await page.evaluate(() => ({
      width: globalThis.innerWidth,
      real: globalThis.document.documentElement.scrollWidth,
      missing: [...globalThis.document.images].filter(i => !i.naturalWidth).map(i => i.src),
      broken: [...globalThis.document.links]
        .map(a => a.href)
        .filter(
          href =>
            !href.startsWith(globalThis.location.origin + '/WorkBot/') &&
            !href.startsWith('https://github.com/HIHU-COCO/WorkBot'),
        ),
    }));
    assert.equal(width, real);
    assert.deepEqual(missing, []);
    assert.deepEqual(broken, []);
  };
  for (const [width, height] of [
    [1440, 960],
    [1024, 768],
    [768, 1024],
    [320, 760],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByText('你的 AI 办公搭档', { exact: true }).first().waitFor();
    const installer = page.locator(`a[href^="${releaseRoot}"]`);
    if (revision) {
      assert.equal(await installer.count(), 1);
      assert.ok(await installer.isVisible());
      assert.equal(await installer.getAttribute('href'), `${releaseRoot}win-${revision}/WorkBot-Setup-x64.exe`);
      assert.equal(await installer.innerText(), '下载 Windows 版');
    } else if (server) {
      assert.equal(await installer.count(), 0);
    }
    await check();
    if (width === 1440 || width === 390)
      await page.screenshot({ path: shots + '/home-' + width + '.png' });
  }
  await click('导航菜单');
  await page.getByRole('navigation').getByRole('link', { name: '帮助文档' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('navigation').waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: '在线体验' }).click();
  await page.locator('.demo .tabs').getByText('专家广场').click();
  await click('数据分析师');
  await page.locator('textarea').fill('Public demo test, do not transmit.');
  await click('发送任务');
  await page.getByRole('dialog').getByRole('link', { name: '桌面端入门' }).click();
  await page.getByText('先体验一条任务', { exact: true }).waitFor();
  assert.equal(page.url(), base + 'docs/');
  if (revision) {
    assert.equal(
      await page.getByRole('link', { name: '下载安装包' }).getAttribute('href'),
      `${releaseRoot}win-${revision}/WorkBot-Setup-x64.exe`,
    );
  }
  await page.reload({ waitUntil: 'networkidle' });
  await check();
  await click('定时任务');
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('每周整理工作记录', { exact: true }).waitFor();
  await page.locator('article a').first().click();
  await page.locator('.welcome h2').getByText('定时任务').waitFor();
  await click('切换至英文');
  await page.getByText('Your AI work companion', { exact: true }).waitFor();
  if (revision) await page.getByRole('link', { name: 'Get for Windows' }).waitFor();
  await check();
  await page.goto(base + 'docs/', { waitUntil: 'networkidle' });
  await page.getByText('Try a sample', { exact: true }).waitFor();
  await check();
  assert.deepEqual(issues, []);
  console.log(
    'Verified',
    base,
    'desktop, phone, 2 locales, direct docs, guide deep link, demo stays client-side.',
  );
} finally {
  await browser?.close();
  server?.httpServer.close();
}
