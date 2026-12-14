// Skin checks run against synthetic state in an isolated browser; no personal files.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = process.env.LIUBAI_TEST_ROOT || path.resolve(__dirname, '../..');
const BASE = new Date('2026-11-30T12:00:00+08:00');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const errors = [], checks = [];
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 1100 }, colorScheme: 'light', timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: BASE });
    await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    const click = selector => page.locator(selector).click();
    const saved = () => page.evaluate(() => window.attentionNative.whenStateSaved());
    const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
    const snapshot = async () => { await page.evaluate(() => window.attentionNative.command('snapshot')); await saved(); return state(); };
    const skin = () => page.locator('.timer-product').getAttribute('data-skin');
    const pick = value => page.locator(`input[name="timer-skin"][value="${value}"]`).check();
    const open = async () => {
      await page.setViewportSize({ width: 720, height: 1100 });
      if (await page.locator('.settings-panel').isHidden()) await click('.settings-button');
      await click('[data-page="skins"]');
    };
    const save = async () => {
      await click('.save-button');
      await page.locator('.settings-panel').waitFor({ state: 'hidden' });
      await saved();
    };
    const seed = async ({ selected = 'classic', theme = 'light', used = 3600, locked = false, custom = false } = {}) => {
      await page.evaluate(async ({ selected, theme, used, locked, custom }) => {
        const now = Date.now(), timer = new AttentionTimerCore.Timer(undefined, now).serialize();
        timer.task = '慢慢来，也会抵达'; timer.focusUsedSeconds = used; timer.focusLocked = locked;
        const appearance = { ...AttentionTimerAppearance.defaults(), theme, skin: selected };
        if (selected === null) delete appearance.skin;
        if (custom) {
          appearance.palettes.light.timeText = '#633e87';
          appearance.palettes.light.taskBackground = '#faf0ff';
          appearance.palettes.dark.timeText = '#f4caff';
          appearance.palettes.dark.taskBackground = '#30263b';
        }
        const value = { privateContent: {
          timer, appearance, stateMinutes: { green: 240, orange: 180, yellow: 120, red: 60 }, selectedState: 'green', ringDragConfirmed: true,
          journal: new AttentionTaskJournal.Journal(undefined, now).serialize(),
          ratings: new AttentionInsights.Ratings(undefined, now).serialize(now),
          workRest: new AttentionWorkRest.Tracker(undefined, now).serialize(),
          dailyCheckIn: { version: 1, entries: [{ day: AttentionDailyCheckIn.dayKey(now), status: 'completed', sleepHours: 8, feeling: 'good', reminderMinutes: 50, mode: 'auto', atMs: now }] },
          focusForecast: { version: 1, entries: [] },
          recordOptions: { historyEnabled: true, showActivity: true, range: 'today', sort: 'recent' }
        } };
        window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: value } } }));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
      }, { selected, theme, used, locked, custom });
      await page.reload(); await snapshot();
      assert(await page.locator('.daily-checkin-overlay').isHidden());
    };
    const accounting = value => ({ timer: value.timer, stateMinutes: value.stateMinutes, journal: value.journal, ratings: value.ratings, dailyCheckIn: value.dailyCheckIn, focusForecast: value.focusForecast });
    const passed = label => { checks.push(label); console.log('PASS', label); };

    for (const selected of [null, 'unknown-skin']) {
      await seed({ selected });
      assert.equal(await skin(), 'classic');
      assert.equal((await state()).appearance.skin, 'classic');
    }
    passed('Legacy and unknown skin values safely restore the classic appearance');

    await seed({ custom: true }); const before = accounting(await state());
    const classicPalettes = JSON.stringify((await state()).appearance.palettes);
    const classicTimeColor = await page.locator('.dial-time').evaluate(el => getComputedStyle(el).color);
    await open();
    assert.deepEqual(await page.locator('input[name="timer-skin"]').evaluateAll(nodes => nodes.map(n => n.value).sort()), ['blue-whale', 'classic']);
    await pick('blue-whale'); assert.equal(await skin(), 'blue-whale');
    assert.equal((await state()).appearance.skin, 'classic');
    assert(await page.locator('.whale-decoration').isVisible());
    await click('.cancel-button'); assert.equal(await skin(), 'classic');
    assert.deepEqual(accounting(await snapshot()), before);
    await open(); assert(await page.locator('input[name="timer-skin"][value="classic"]').isChecked());
    await pick('blue-whale'); await click('.settings-close'); assert.equal(await skin(), 'classic');
    passed('Skin options preview immediately; cancel and red close discard the draft without changing data');

    await open(); await pick('blue-whale'); await click('.settings-collapse');
    assert.equal(await skin(), 'classic'); assert(await page.locator('.settings-panel').isHidden());
    await open(); assert.equal(await skin(), 'blue-whale');
    assert(await page.locator('input[name="timer-skin"][value="blue-whale"]').isChecked());
    await save(); assert.equal((await state()).appearance.skin, 'blue-whale');
    assert.equal(JSON.stringify((await state()).appearance.palettes), classicPalettes);
    assert.deepEqual(accounting(await snapshot()), before);
    await page.reload(); assert.equal(await skin(), 'blue-whale');
    assert.equal(JSON.stringify((await state()).appearance.palettes), classicPalettes);
    assert.deepEqual(accounting(await snapshot()), before);
    await open(); await pick('classic'); await save();
    assert.equal(JSON.stringify((await state()).appearance.palettes), classicPalettes);
    assert.equal(await page.locator('.dial-time').evaluate(el => getComputedStyle(el).color), classicTimeColor);
    await open(); await pick('blue-whale'); await save();
    passed('Collapse, save and reload preserve the whale, accounting and both custom classic palettes; switching back restores the custom colors');

    await open(); await click('.restore-page-button');
    assert.equal(await skin(), 'classic'); assert.equal((await state()).appearance.skin, 'blue-whale');
    await click('.cancel-button'); assert.equal(await skin(), 'blue-whale');
    await open(); await click('.restore-page-button'); await save();
    assert.equal(await skin(), 'classic');
    await open(); await pick('blue-whale'); await save();
    await open(); await click('.reset-all-button'); assert.equal(await skin(), 'classic');
    await click('.cancel-button'); assert.equal(await skin(), 'blue-whale');
    await open(); await click('.reset-all-button'); await save(); await page.reload();
    assert.equal(await skin(), 'classic'); assert.equal((await state()).timer.focusUsedSeconds, 3600);
    assert.equal((await state()).timer.task, '慢慢来，也会抵达');
    passed('Page and all-settings reset affect the draft first and restore classic only after saving');

    await seed(); await open(); await pick('blue-whale'); await saved();
    // Hold only the changed-skin candidate; incidental unchanged snapshots remain usable.
    await page.evaluate(() => {
      window.__originalSkinSave = window.openai.setWidgetState.bind(window.openai);
      window.openai.setWidgetState = value => value.privateContent.appearance.skin === 'blue-whale'
        ? new Promise((resolve, reject) => { window.__pendingSkin = { value, resolve, reject }; })
        : window.__originalSkinSave(value);
    });
    await click('.save-button');
    await page.waitForFunction(() => Boolean(window.__pendingSkin));
    assert(await page.locator('.save-button').isDisabled());
    assert(await page.locator('.settings-close').isDisabled());
    assert(await page.locator('input[name="timer-skin"][value="classic"]').isDisabled());
    await page.keyboard.press('Escape'); assert(await page.locator('.settings-panel').isVisible());
    assert.equal(await page.evaluate(() => window.attentionNative.command('toggle').running), false, 'Native timer shortcuts must not start work while settings ACK is pending');
    await page.clock.runFor(1000);
    assert.equal(await page.evaluate(() => window.attentionNative.command('snapshot').privateContent.timer.focusUsedSeconds), 3600);
    await page.evaluate(() => {
      window.openai.setWidgetState = window.__originalSkinSave;
      window.__pendingSkin.reject(new Error('隔离测试：皮肤保存失败，请重试。'));
    });
    await page.locator('.settings-error').waitFor({ state: 'visible' });
    assert(await page.locator('.save-button').isEnabled());
    assert(await page.locator('input[name="timer-skin"][value="blue-whale"]').isChecked());
    assert.equal((await snapshot()).appearance.skin, 'classic');
    await save(); await page.reload(); assert.equal(await skin(), 'blue-whale');
    passed('State ACK failure retains the skin draft, blocks close and native timer shortcuts, preserves saved state and allows retry');

    await seed({ selected: 'blue-whale', used: 14400, locked: true });
    const lockedBefore = accounting(await state()); await open(); await pick('classic'); await save();
    await open(); await pick('blue-whale'); await save(); await page.reload();
    assert.deepEqual(accounting(await snapshot()), lockedBefore);
    assert(await page.locator('.timer-switch').isDisabled());
    await page.evaluate(() => window.attentionNative.command('toggle'));
    assert.equal((await snapshot()).timer.running, false);
    passed('Switching either way preserves exhausted-day lock, used seconds, budget and history');

    const dialColors = [];
    for (const theme of ['light', 'dark']) {
      await seed({ selected: 'blue-whale', theme });
      assert.equal(await skin(), 'blue-whale');
      dialColors.push(await page.locator('.dial-time').evaluate(el => getComputedStyle(el).color));
      assert.equal(await page.locator('.timer-product').evaluate(el => getComputedStyle(el).colorScheme), theme);
      assert(await page.locator('.whale-decoration').isVisible());
    }
    assert.notEqual(dialColors[0], dialColors[1]);
    await seed({ selected: 'blue-whale', theme: 'system' });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    assert.equal(await page.locator('.dial-time').evaluate(el => getComputedStyle(el).color), dialColors[1]);
    const moving = await page.locator('.whale-decoration').evaluate(el => [el, ...el.querySelectorAll('*')].filter(node => {
      const style = getComputedStyle(node); return style.animationName !== 'none' && style.animationDuration.split(',').some(value => parseFloat(value) > 0.01);
    }).length);
    assert.equal(moving, 0, 'Reduced motion must suppress decorative animations');
    passed('Whale supports light, dark, system appearance and reduced motion without unreadable inherited text');

    await seed({ selected: 'blue-whale' }); await page.setViewportSize({ width: 506, height: 1100 });
    const targets = ['.dial-time', '.timer-switch', '.settings-button', '.widget-close', '.widget-suspend', '.activity-launcher', '.manual-add-launcher', '.task-editor'];
    const geometry = await page.locator('#attention-timer').evaluate((root, targets) => {
      const bounds = root.getBoundingClientRect();
      return targets.map(selector => {
        const el = root.querySelector(selector), rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return { selector, visible: rect.width > 0 && rect.height > 0, inside: rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom, reachable: hit === el || el.contains(hit) };
      });
    }, targets);
    for (const item of geometry) assert(item.visible && item.inside && item.reachable, JSON.stringify(item));
    await click('.timer-switch'); await page.clock.runFor(1000); assert.equal((await snapshot()).timer.running, true);
    await click('.timer-switch'); assert.equal((await snapshot()).timer.running, false);
    await click('.activity-launcher'); assert(await page.locator('.analysis-panel').isVisible());
    await click('.analysis-close'); await click('.manual-add-launcher'); assert(await page.locator('.manual-entry-overlay').isVisible());
    await click('.manual-entry-cancel');
    if (await page.locator('.analysis-panel').isVisible()) await click('.analysis-close');
    await open(); assert(await page.locator('[data-settings-page="skins"]').isVisible());
    await click('.settings-zoom'); assert(await page.locator('[data-settings-page="skins"]').isVisible());
    await click('.settings-close');
    passed('Compact whale controls remain within bounds and clickable; timer, analysis, manual entry and zoomed settings still operate');

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks, pageErrors: errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
