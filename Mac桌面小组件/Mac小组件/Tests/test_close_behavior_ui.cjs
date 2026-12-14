const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Isolated browser/native-bridge contract checks. No actual app or personal state.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = process.env.LIUBAI_TEST_ROOT || path.resolve(__dirname, '../..');
const BASE = new Date('2026-11-28T12:00:00+08:00');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const errors = [], checks = [];
  try {
    const page = await browser.newPage({ viewport: { width: 920, height: 1100 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const prefKey = 'liubai-close-test-prefs', stateKey = 'liubai-close-test-state';
      // The initial host preference object intentionally predates closeBehavior.
      window.__hostPreferences = JSON.parse(localStorage.getItem(prefKey) || '{"alwaysOnTop":false}');
      window.__nativePreferences = { ...window.__hostPreferences };
      window.__nativeInitialState = JSON.parse(localStorage.getItem(stateKey) || 'null');
      window.__windowActions = [];
      window.__preferenceRequests = [];
      window.__preferenceMode = 'auto';
      window.__finishPreference = (request, ok) => {
        if (ok) {
          window.__hostPreferences = { ...window.__hostPreferences, ...request.preferences };
          localStorage.setItem(prefKey, JSON.stringify(window.__hostPreferences));
        }
        window.attentionNative.resolvePreferences({ requestId: request.requestId, ok,
          preferences: { ...window.__hostPreferences }, error: ok ? undefined : '隔离测试：设置保存失败' });
      };
      window.webkit = { messageHandlers: { native: { postMessage(message) {
        if (message.type === 'save') {
          localStorage.setItem(stateKey, JSON.stringify(message.state));
          queueMicrotask(() => window.attentionNative.resolveStateSave({ requestId: message.requestId, ok: true }));
        } else if (message.type === 'preferences') {
          window.__preferenceRequests.push(message);
          if (window.__preferenceMode === 'auto') queueMicrotask(() => window.__finishPreference(message, true));
        } else if (message.type === 'widgetAction') window.__windowActions.push(message.action);
      } } } };
    });
    await page.clock.install({ time: BASE });
    await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const command = action => page.evaluate(async action => {
      window.attentionNative.command(action); await window.attentionNative.whenStateSaved();
    }, action);
    const snapshot = async () => { await command('snapshot'); return page.evaluate(() => JSON.parse(JSON.stringify(window.openai.widgetState.privateContent))); };
    const prefs = () => page.evaluate(() => window.attentionNative.getPreferences());
    const open = async () => {
      if (await page.locator('.settings-panel').isHidden()) await page.locator('.settings-button').click();
      await page.locator('[data-page=general]').click();
    };
    const save = async () => {
      await page.locator('.save-button').click();
      await page.locator('.settings-panel').waitFor({ state: 'hidden' });
      await page.evaluate(() => window.attentionNative.whenStateSaved());
    };
    const label = () => page.locator('.widget-close').getAttribute('aria-label');
    const seed = async () => {
      await page.evaluate(async () => {
        const now = Date.now(), timer = new AttentionTimerCore.Timer(undefined, now).serialize();
        timer.task = '关闭方式隔离示例';
        const state = { privateContent: { dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer, journal: new AttentionTaskJournal.Journal(undefined, now).serialize(),
          ratings: new AttentionInsights.Ratings(undefined, now).serialize(now), workRest: new AttentionWorkRest.Tracker(undefined, now).serialize(),
          appearance: AttentionTimerAppearance.defaults(), stateMinutes: { green: 240, orange: 180, yellow: 120, red: 60 }, selectedState: 'green', ringDragConfirmed: false,
          recordOptions: { historyEnabled: true, showActivity: true, range: 'today', sort: 'recent' } } };
        window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: state } } }));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
        window.__windowActions = [];
      });
    };

    assert.equal((await prefs()).closeBehavior, 'pause');
    assert.equal((await prefs()).alwaysOnTop, false, 'Old unrelated preferences are preserved');
    await open();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause');
    assert.deepEqual(await page.locator('#close-behavior option').evaluateAll(nodes => nodes.map(n => n.value)), ['pause', 'hide']);
    assert.equal(await page.locator('[data-reset-setting="native:closeBehavior"]').count(), 1);
    await page.locator('.cancel-button').click();
    const defaultLabel = await label();
    assert.match(defaultLabel, /暂停/); assert.doesNotMatch(defaultLabel, /不暂停/);
    checks.push('Legacy host preferences without closeBehavior default to pause and preserve unrelated settings');

    await seed(); await command('toggle'); await page.clock.runFor(1250);
    await page.locator('.widget-close').click();
    let s = await snapshot();
    assert.equal(s.timer.running, false); assert.equal(s.timer.focusUsedSeconds, 0);
    assert.equal(s.journal.entries.length, 0); assert.equal(s.workRest.continuousSeconds, 0);
    assert.deepEqual(await page.evaluate(() => window.__windowActions), ['close']);
    await page.clock.fastForward(12000); s = await snapshot();
    assert.equal(s.timer.focusUsedSeconds, 0); assert.equal(s.journal.entries.length, 0);
    checks.push('Default red close cancels a 1.25 second accidental run without recording usage and emits the native close request');

    await seed(); await command('toggle'); await page.clock.runFor(1250);
    await page.locator('.widget-suspend').click(); await page.clock.fastForward(12000);
    s = await snapshot();
    assert.equal(s.timer.running, true); assert.equal(s.timer.focusUsedSeconds, 13.25);
    assert.deepEqual(await page.evaluate(() => window.__windowActions), ['hide']);
    checks.push('Orange hide continues timing regardless of the red close default');
    await command('pause');

    await open(); await page.locator('#close-behavior').selectOption('hide');
    assert.equal((await prefs()).closeBehavior, 'pause'); assert.equal(await label(), defaultLabel);
    await page.locator('.cancel-button').click(); await open();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause');
    await page.locator('#close-behavior').selectOption('hide'); await page.locator('.settings-collapse').click();
    assert(await page.locator('.settings-panel').isHidden()); assert.equal((await prefs()).closeBehavior, 'pause');
    await open(); assert.equal(await page.locator('#close-behavior').inputValue(), 'hide');
    await page.locator('.settings-close').click(); await open();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause');
    checks.push('Cancel discards close drafts; collapse preserves only the unsaved draft');

    const beforeFailure = await snapshot();
    await page.locator('#close-behavior').selectOption('hide');
    await page.evaluate(() => { window.__preferenceMode = 'hold'; });
    await page.locator('.save-button').click();
    assert(await page.locator('#close-behavior').isDisabled());
    assert(await page.locator('.settings-close').isDisabled());
    assert.equal((await prefs()).closeBehavior, 'pause'); assert.equal(await label(), defaultLabel);
    assert.equal(await page.evaluate(() => window.__preferenceRequests.at(-1).preferences.closeBehavior), 'hide');
    await page.evaluate(() => window.__finishPreference(window.__preferenceRequests.at(-1), false));
    await page.locator('#close-behavior').waitFor({ state: 'visible' });
    assert(await page.locator('#close-behavior').isEnabled());
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal((await prefs()).closeBehavior, 'pause'); assert.equal(await label(), defaultLabel);
    assert.equal(await page.evaluate(() => window.__hostPreferences.closeBehavior), undefined);
    assert.deepEqual((await snapshot()).timer, beforeFailure.timer);
    assert.deepEqual((await snapshot()).journal, beforeFailure.journal);
    await page.evaluate(() => { window.__preferenceMode = 'auto'; }); await save();
    assert.equal((await prefs()).closeBehavior, 'hide');
    const hideLabel = await label(); assert.notEqual(hideLabel, defaultLabel); assert.match(hideLabel, /不暂停|继续|仅隐藏/);
    await page.reload(); assert.equal((await prefs()).closeBehavior, 'hide'); assert.equal(await label(), hideLabel);
    checks.push('Native preference ACK wait/failure is atomic; retry commits hide and restores it on reload');

    await seed(); await command('toggle'); await page.clock.runFor(2000);
    await page.locator('.widget-close').click(); await page.clock.fastForward(12000);
    s = await snapshot(); assert.equal(s.timer.running, true); assert.equal(s.timer.focusUsedSeconds, 14);
    assert.equal(s.journal.entries.reduce((n, row) => n + row.focusSeconds, 0), 14);
    assert.equal(s.journal.entries.length, 1);
    assert.deepEqual(await page.evaluate(() => window.__windowActions), ['close']);
    await command('pause'); const paused = await snapshot();
    for (const selector of ['.widget-close', '.widget-suspend']) await page.locator(selector).click();
    await page.clock.fastForward(12000); s = await snapshot();
    assert.equal(s.timer.running, false); assert.deepEqual(s.timer, paused.timer); assert.deepEqual(s.journal, paused.journal);
    checks.push('Saved hide behavior preserves active record continuity and never restarts a paused timer');

    await open(); await page.locator('[data-reset-setting="native:closeBehavior"]').click();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause'); assert.equal((await prefs()).closeBehavior, 'hide');
    await page.locator('.cancel-button').click(); await open();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'hide');
    await page.locator('[data-reset-setting="native:closeBehavior"]').click(); await save();
    assert.equal((await prefs()).closeBehavior, 'pause'); assert.equal(await label(), defaultLabel);
    checks.push('Individual reset changes only the draft until saved and returns red close to pause');

    await open(); await page.locator('#close-behavior').selectOption('hide'); await save();
    await open(); await page.locator('.reset-all-button').click();
    assert.equal(await page.locator('#close-behavior').inputValue(), 'pause'); assert.equal((await prefs()).closeBehavior, 'hide');
    await page.locator('.cancel-button').click(); assert.equal((await prefs()).closeBehavior, 'hide');
    await open(); await page.locator('.reset-all-button').click(); await save();
    assert.equal((await prefs()).closeBehavior, 'pause'); assert.equal(await label(), defaultLabel);
    await page.reload(); assert.equal((await prefs()).closeBehavior, 'pause');
    checks.push('All-settings reset supports cancel and persists the default pause behavior only after save');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
