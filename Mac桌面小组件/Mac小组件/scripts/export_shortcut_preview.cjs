const completeTestCheckIn = require('../Tests/complete_test_checkin.cjs');
// All preview data is synthetic and runs in a new browser profile.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path'), assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..'), OUT = path.join(ROOT, '素材库/时钟类型');
const BASE = new Date('2026-11-30T12:00:00+08:00');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 1100 }, deviceScaleFactor: 2, colorScheme: 'light', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' });
    const errors = [], results = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__nativePreferences = { widgetShortcut: 'ctrl-alt-space', timerShortcut: 'ctrl-alt-return', settingsShortcut: 'ctrl-alt-comma',
        effectiveWidgetShortcut: 'ctrl-alt-space', effectiveTimerShortcut: 'ctrl-alt-return', effectiveSettingsShortcut: 'ctrl-alt-comma', error: '' };
      window.webkit = { messageHandlers: { native: { postMessage(message) {
        if (message.type === 'save') queueMicrotask(() => window.attentionNative.resolveStateSave({ requestId: message.requestId, ok: true }));
      } } } };
    });
    await page.clock.install({ time: BASE }); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page);
    await page.evaluate(async () => {
      const now = Date.now(), timer = new AttentionTimerCore.Timer(undefined, now).serialize();
      timer.task = '读几页书'; timer.focusUsedSeconds = 3600;
      const demo = { privateContent: { timer, journal: new AttentionTaskJournal.Journal(undefined, now).serialize(), ratings: new AttentionInsights.Ratings(undefined, now).serialize(now),
        workRest: new AttentionWorkRest.Tracker(undefined, now).serialize(), appearance: { ...AttentionTimerAppearance.defaults(), theme: 'light' },
        stateMinutes: { green: 240, orange: 180, yellow: 120, red: 60 }, selectedState: 'green', recordOptions: { historyEnabled: true, showActivity: true, range: 'today', sort: 'recent' },
        dailyCheckIn: { version: 1, entries: [{ day: AttentionDailyCheckIn.dayKey(now), status: 'skipped', atMs: now }] }, focusForecast: { version: 1, entries: [] } } };
      window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: demo } } }));
      window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
    });
    const shot = async (suffix, selectors) => {
      await page.evaluate(() => document.activeElement?.blur()); await page.mouse.move(0, 0);
      const geometry = await page.locator('#attention-timer').evaluate((root, selectors) => {
        const b = root.getBoundingClientRect();
        return { width: b.width, height: b.height, controls: selectors.map(selector => { const e = document.querySelector(selector), r = e.getBoundingClientRect(); return { selector, visible: e.getClientRects().length > 0, inside: r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom }; }) };
      }, selectors);
      for (const c of geometry.controls) assert(c.visible && c.inside, `${suffix}: ${c.selector} clipped`);
      const file = path.join(OUT, `留白-1.28${suffix}.png`);
      await page.locator('#attention-timer').screenshot({ path: file, omitBackground: true, animations: 'disabled' });
      results.push({ file, ...geometry });
    };
    await page.setViewportSize({ width: 506, height: 1100 });
    await shot('', ['.timer-switch', '.task-panel']);
    await page.locator('.settings-button').click(); await page.setViewportSize({ width: 720, height: 1100 }); await page.locator('[data-page=general]').click();
    await shot('-设置', ['#widget-shortcut', '#timer-shortcut', '#settings-shortcut', '.save-button']);
    await page.locator('.settings-zoom').click(); await page.setViewportSize({ width: 920, height: 1100 });
    await shot('-设置展开', ['#widget-shortcut', '#timer-shortcut', '#settings-shortcut', '.save-button']);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, previews: results, pageErrors: errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
