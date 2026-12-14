// Fresh local fixture only; never reads the user's native state or browser profile.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const VERSION = readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 920, height: 1100 }, deviceScaleFactor: 2, colorScheme: 'light', timezoneId: 'Asia/Shanghai' });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const now = new Date('2026-11-28T12:00:00+08:00');
    await page.clock.install({ time: now }); await page.clock.pauseAt(now);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    await page.locator('.task-editor').fill('整理阅读笔记');
    await page.locator('.task-editor').press('Enter');
    await page.evaluate(() => document.activeElement?.blur());
    assert.equal(await page.locator('.dial-time').textContent(), '4:00');
    assert.equal(await page.locator('.dial-phase').count(), 0);
    assert.match(await page.locator('.widget-suspend').getAttribute('title'), /不暂停计时/);
    const file = path.join(ROOT, `素材库/时钟类型/留白-${VERSION}.png`);
    await page.locator('#attention-timer').screenshot({ path: file, omitBackground: true, animations: 'disabled' });
    await page.locator('.settings-button').click();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause');
    const setting = await page.locator('#close-behavior').boundingBox();
    const panel = await page.locator('.settings-panel').boundingBox();
    assert(setting && panel && setting.x >= panel.x && setting.x + setting.width <= panel.x + panel.width);
    const settingsFile = path.join(ROOT, `素材库/时钟类型/留白-${VERSION}-关闭设置.png`);
    await page.locator('.settings-panel').screenshot({ path: settingsFile, omitBackground: true, animations: 'disabled' });
    assert.deepEqual(errors, []); console.log(JSON.stringify([file, settingsFile]));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
