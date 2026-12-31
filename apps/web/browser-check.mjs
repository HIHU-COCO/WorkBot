import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { createSite } from './server/main.ts';
import { digest, Store } from './server/store.ts';

const dir = mkdtempSync(join(tmpdir(), 'wb-browser-'));
const store = new Store(dir);
const app = createSite(store);
let browser;
const issues = [];
const shots = '.local/browser';
mkdirSync(shots, { recursive: true });
try {
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + app.address().port;
  browser = await chromium.launch({ executablePath: process.env.WB_BROWSER });
  const p = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'reduce' });
  p.setDefaultTimeout(6500);
  p.on('pageerror', e => issues.push(e.message));
  p.on('console', e => {
    if (e.type() === 'error' && !e.text().includes('status of 4')) issues.push(e.text());
  });
  const goto = path => p.goto(base + path);
  const click = name => p.getByRole('button', { name, exact: true }).click();
  const field = (name, value) => p.locator('[name="' + name + '"]').fill(value);
  const shot = file => p.screenshot({ path: shots + '/' + file + '.png' });
  const see = text => p.getByText(text, { exact: true }).first().waitFor();
  const fit = async name => {
    const result = await p.evaluate(() => ({
      width: globalThis.innerWidth,
      scroll: globalThis.document.documentElement.scrollWidth,
      bad: [...globalThis.document.querySelectorAll('body *')]
        .filter(x => x.getBoundingClientRect().right > globalThis.innerWidth + 2)
        .map(x => x.className)
        .slice(0, 4),
    }));
    if (result.scroll > result.width) issues.push({ name, result });
  };
  await goto('/portal');
  await see('欢迎使用 WorkBot');
  const email = p.locator('input[name=email]');
  const secret = p.locator('input[name=password]');
  for (const width of [1440, 1366, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: width === 1366 ? 768 : 900 });
    await fit('login');
    const form = await p.locator('.login-card').boundingBox();
    const showcase = await p.locator('.login-showcase').boundingBox();
    if (width <= 390) assert.ok(form.y + form.height < showcase.y);
    else assert.ok(showcase.x + showcase.width < form.x);
    if (width === 1366) assert.ok(showcase.y + showcase.height <= 768);
    if (width === 1440 || width === 390) await shot('login-' + width);
  }
  await click('导航菜单');
  await p.getByRole('navigation').getByText('下载中心').waitFor();
  await p.keyboard.press('Escape');
  await p.getByRole('navigation').waitFor({ state: 'hidden' });
  await click('上一个案例');
  assert.equal(await p.locator('.login-caption a').innerText(), '会议行动清单');
  await click('下一个案例');
  await click('项目进度汇报');
  await p.locator('.login-caption a').click();
  await see('把项目进展讲清楚');
  await goto('/portal?signup=1');
  await p.locator('input[name=name]').waitFor();
  await fit('signup');
  await click('切换至英文');
  await see('Welcome to WorkBot');
  await p.locator('input[name=name]').waitFor();
  await fit('en signup');
  await click('Switch to Chinese');
  await see('欢迎使用 WorkBot');
  await click('邮箱登录');
  await click('登录');
  assert.equal(await email.evaluate(el => el.validity.valueMissing), true);
  await email.fill('web@example.test');
  await secret.fill('temp-password');
  await click('显示密码');
  assert.equal(await secret.getAttribute('type'), 'text');
  await click('免费注册');
  assert.equal(await email.inputValue(), 'web@example.test');
  assert.equal(await secret.getAttribute('type'), 'password');
  assert.equal(await secret.inputValue(), '');
  await p.getByRole('link', { name: '体验 WorkBot' }).click();
  await p.locator('#demo').waitFor();
  assert.equal(new URL(p.url()).hash, '#demo');
  await goto('/download-list');
  await see('尚无发布记录。');
  const sha = digest('sample');
  writeFileSync(join(store.files, sha), 'sample');
  store.db
    .prepare('INSERT INTO releases(version,platform,size,sha,zh,en,created) VALUES(?,?,?,?,?,?,?)')
    .run('2026.12.25', 'win', 6, sha, '本地测试版', 'Local test build', Date.now());
  await goto('/');
  await see('下载 Windows 版');
  assert.equal(await p.locator('button.send').isDisabled(), true);
  for (const width of [320, 375, 390, 414, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 900 });
    await fit('home');
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  await click('导航菜单');
  await p.locator('nav').getByText('产品体验').click();
  await p.locator('nav').waitFor({ state: 'hidden' });
  for (const title of ['岗位套件', '技能与连接器', '定时任务', 'DSH 插件', '专家广场']) {
    await p.locator('.demo .tabs').getByText(title).click();
    assert.equal(await p.locator('.welcome h2').textContent(), title);
    await fit(title);
  }
  await click('数据分析师');
  await p.locator('select').selectOption({ label: 'Kimi' });
  await click('发送任务');
  await p.keyboard.press('Escape');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await click('发送任务');
  await click('登录并保存');
  await see('任务已暂存，登录后即可保存。');
  await click('免费注册');
  await field('email', 'web@example.test');
  await field('name', '测试用户');
  const password = randomUUID();
  await field('password', password);
  await click('注册');
  await see('保存任务');
  assert.equal(new URL(p.url()).search, '');
  assert.match(await p.locator('textarea').inputValue(), /订单数据/);
  await click('保存任务');
  await see('任务已保存。');
  await p.reload();
  await see('删除');
  await fit('tasks');
  await shot('draft');
  await click('删除');
  await click('确认删除');
  await see('暂无已保存的任务。');
  await goto('/portal/pricing');
  await click('免费试用 Pro');
  await see('已开通 Pro 试用。');
  await field('code', 'invalid');
  await click('立即兑换');
  await see('兑换码无效或已使用。');
  await fit('redeem error');
  await shot('invalid');
  await goto('/admin');
  await see('当前账户没有管理权限。');
  store.db.prepare('UPDATE users SET admin=1 WHERE id=1').run();
  await p.reload();
  await click('生成一次性兑换码');
  const code = await p.locator('pre').innerText();
  await fit('admin-mobile');
  await shot('manage-phone');
  await click('下架');
  await see('上架');
  await click('上架');
  await see('下架');
  await p.setViewportSize({ width: 1320, height: 900 });
  await shot('manage');
  await goto('/portal/pricing');
  await field('code', code);
  await click('立即兑换');
  await see('兑换成功。');
  assert.equal(store.account(1).credits, 220);
  await shot('plan');
  await goto('/portal/settings');
  await field('name', 'New name');
  await click('保存修改');
  await see('已保存更改。');
  await field('current', password);
  await field('password', password + '1');
  await click('更新密码');
  await see('密码已更新，其他设备已退出。');
  await click('退出登录');
  await see('免费注册');
  await field('email', 'web@example.test');
  await field('password', password);
  const gate = Promise.withResolvers();
  await p.route(
    '**/api/login',
    async route => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await click('登录');
  try {
    await see('处理中…');
    assert.equal(await p.locator('.login-submit').isDisabled(), true);
    assert.equal(await p.getByRole('button', { name: '免费注册' }).isDisabled(), true);
  } finally {
    gate.resolve();
  }
  await see('邮箱或密码有误，请重新输入。');
  assert.equal(
    await p.getByRole('alert').evaluate(el => el === el.ownerDocument.activeElement),
    true,
  );
  await field('password', password + '1');
  await p.getByRole('alert').waitFor({ state: 'hidden' });
  await click('登录');
  await see('你好，New name');
  await shot('account');
  const checkReleasePage = async (path, expected) => {
    await goto(path);
    await see(expected);
    const text = await p.locator('main').textContent();
    assert.doesNotMatch(text, /SHA-?256|校验值|checksums?/i);
    assert.ok(!text.includes(sha));
  };
  await checkReleasePage('/docs', '安装桌面端');
  await click('定时任务');
  await see('每周整理工作记录');
  await checkReleasePage('/changelog', '本地测试版');
  await checkReleasePage('/download-list', '历史版本');
  const [file] = await Promise.all([
    p.waitForEvent('download'),
    p.locator('a[download],.platforms a.button').first().click(),
  ]);
  assert.equal(await file.failure(), null);
  assert.match(file.suggestedFilename(), /WorkBot.*exe/);
  await goto('/');
  await p.locator('.cases .tabs button').nth(1).click();
  await see('把项目进展讲清楚');
  await click('切换至英文');
  await see('Your AI work companion');
  for (const width of [320, 390, 768, 980, 1366]) {
    await p.setViewportSize({ width, height: 830 });
    await fit('en home');
  }
  await checkReleasePage('/docs', 'Install the desktop app');
  await checkReleasePage('/changelog', 'Local test build');
  await checkReleasePage('/download-list', 'Version history');
  await goto('/portal/pricing');
  await see('Redeem');
  await p.setViewportSize({ width: 360, height: 800 });
  await fit('en plan');
  console.log(
    'Completed public pages, drafts, sign-in, plan, codes, roles, release controls, password, download, zh/en, responsive checks.',
  );
  assert.deepEqual(issues, []);
} finally {
  await browser?.close();
  app.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
}
