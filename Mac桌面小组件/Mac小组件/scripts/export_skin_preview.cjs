// Reproducible skin previews use only isolated synthetic state.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const ROOT = process.env.LIUBAI_TEST_ROOT || path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, '素材库/时钟类型');
const VERSION = '1.25';
const BASE = new Date('2026-11-30T12:00:00+08:00');
(async () => {
  const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    fs.mkdirSync(OUT, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 506, height: 1100 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce', timezoneId: 'Asia/Shanghai' });
    const errors = [], previews = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: BASE }); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    const seed = async (theme = 'light', skin = 'blue-whale') => {
      await page.evaluate(async ({ theme, skin }) => {
        const now = Date.now(), timer = new AttentionTimerCore.Timer(undefined, now).serialize();
        timer.task = '慢慢来，也会抵达'; timer.focusUsedSeconds = 3600;
        const value = { privateContent: {
          timer, appearance: { ...AttentionTimerAppearance.defaults(), theme, skin },
          stateMinutes: { green: 240, orange: 180, yellow: 120, red: 60 }, selectedState: 'green',
          journal: new AttentionTaskJournal.Journal(undefined, now).serialize(),
          ratings: new AttentionInsights.Ratings(undefined, now).serialize(now),
          workRest: new AttentionWorkRest.Tracker(undefined, now).serialize(),
          dailyCheckIn: { version: 1, entries: [{ day: AttentionDailyCheckIn.dayKey(now), status: 'completed', sleepHours: 8, feeling: 'good', reminderMinutes: 50, mode: 'auto', atMs: now }] },
          focusForecast: { version: 1, entries: [] },
          recordOptions: { historyEnabled: true, showActivity: true, range: 'today', sort: 'recent' }
        } };
        window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: value } } }));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
      }, { theme, skin });
      await page.reload(); assert(await page.locator('.daily-checkin-overlay').isHidden());
    };
    const shot = async (suffix, required = ['.dial-time', '.timer-switch', '.task-editor', '.settings-button']) => {
      await page.evaluate(() => document.activeElement?.blur());
      const geometry = await page.locator('#attention-timer').evaluate((root, required) => {
        const b = root.getBoundingClientRect();
        return { width: b.width, height: b.height, controls: required.map(selector => {
          const el = root.querySelector(selector), r = el.getBoundingClientRect();
          return { selector, visible: el.getClientRects().length > 0, inside: r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom };
        }) };
      }, required);
      for (const item of geometry.controls) assert(item.visible && item.inside, `${suffix}: ${JSON.stringify(item)}`);
      const file = path.join(OUT, `留白-${VERSION}${suffix}.png`);
      await page.locator('#attention-timer').screenshot({ path: file, omitBackground: true, animations: 'disabled' });
      previews.push({ file, ...geometry });
    };
    await seed(); await shot('');
    await seed('dark'); await shot('-深色');
    await seed('light', 'classic'); await shot('-经典');
    await seed(); await page.setViewportSize({ width: 720, height: 1100 });
    await page.locator('.settings-button').click(); await page.locator('[data-page="skins"]').click();
    await shot('-皮肤设置', ['input[name="timer-skin"][value="classic"]', 'input[name="timer-skin"][value="blue-whale"]', '.save-button', '.cancel-button']);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, previews, pageErrors: errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
