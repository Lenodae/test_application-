const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Isolated generated-document checks. Sleep/lock are simulated; no system sleep.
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
    await page.clock.install({ time: BASE }); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const command = (action, detail) => page.evaluate(async ({ action, detail }) => {
      window.attentionNative.command(action, detail); await window.attentionNative.whenStateSaved();
    }, { action, detail });
    const snapshot = async () => { await command('snapshot'); return page.evaluate(() => JSON.parse(JSON.stringify(window.openai.widgetState.privateContent))); };
    const now = () => page.evaluate(() => Date.now());
    // Move both clocks without running interval callbacks until the native events
    // have been delivered. Separate wall/monotonic deltas also model clock edits.
    const deliverAfterGap = async (wallGap, monoGap, commands) => {
      const result = await page.evaluate(async ({ wallGap, monoGap, commands }) => {
        const dateNow = Date.now, monoNow = performance.now.bind(performance);
        const wall = dateNow(), mono = monoNow();
        Date.now = () => wall + wallGap;
        performance.now = () => mono + monoGap;
        try {
          const views = commands.map(({ action, detail }) => window.attentionNative.command(action, detail));
          await window.attentionNative.whenStateSaved();
          return { views, finalWall: wall + wallGap };
        } finally { Date.now = dateNow; performance.now = monoNow; }
      }, { wallGap, monoGap, commands });
      // Align Playwright with the simulated delivery point before timers run.
      await page.clock.setSystemTime(result.finalWall - monoGap);
      await page.clock.fastForward(monoGap);
      return result.views;
    };
    const seconds = state => state.timer.focusUsedSeconds;
    const journalSeconds = state => state.journal.entries.reduce((n, row) => n + row.focusSeconds, 0);
    const seed = async (used = 0, closeBehavior = 'pause') => {
      await page.evaluate(async used => {
        const now = Date.now(), timer = new AttentionTimerCore.Timer(undefined, now).serialize();
        timer.task = '后台与睡眠隔离示例'; timer.focusUsedSeconds = used;
        const demo = { privateContent: { dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer, journal: new AttentionTaskJournal.Journal(undefined, now).serialize(),
          ratings: new AttentionInsights.Ratings(undefined, now).serialize(now), workRest: new AttentionWorkRest.Tracker(undefined, now).serialize(),
          appearance: AttentionTimerAppearance.defaults(), stateMinutes: { green: 240, orange: 180, yellow: 120, red: 60 }, selectedState: 'green', ringDragConfirmed: false,
          recordOptions: { historyEnabled: true, showActivity: true, range: 'today', sort: 'recent' } } };
        window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: demo } } }));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
      }, used);
      await page.reload();
      await page.evaluate(closeBehavior => {
        window.attentionNative.updatePreferences({ closeBehavior });
        window.__windowActions = []; window.attentionNative.widgetAction = action => window.__windowActions.push(action);
      }, closeBehavior);
    };

    for (const [selector, behavior, action] of [['.widget-close', 'hide', 'close'], ['.widget-suspend', 'pause', 'hide']]) {
      await seed(0, behavior); await command('toggle'); await page.clock.runFor(1250);
      await page.locator(selector).click();
      assert.equal((await snapshot()).timer.running, true);
      assert.deepEqual(await page.evaluate(() => window.__windowActions), [action]);
      await page.clock.fastForward(12000); const s = await snapshot();
      assert.equal(s.timer.running, true); assert.equal(seconds(s), 13.25);
      assert.equal(journalSeconds(s), seconds(s)); assert.equal(s.journal.entries.length, 1);
      assert.equal(s.workRest.resting, false);
      checks.push(`${selector}: hide behavior preserves an active record across a 12 second delayed callback`);
    }
    await seed(); await command('toggle'); await page.clock.runFor(2000);
    await page.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('visibilitychange')); window.attentionNative.command('finishEditing'); });
    await page.clock.runFor(1500); let s = await snapshot();
    assert.equal(s.timer.running, true); assert.equal(seconds(s), 3.5); assert.equal(journalSeconds(s), 3.5);
    checks.push('Focus loss and visibility events keep accruing time without a sleep command');
    await command('pause'); const before = await snapshot();
    for (const selector of ['.widget-close', '.widget-suspend']) await page.locator(selector).click();
    await page.clock.fastForward(12000); s = await snapshot();
    assert.equal(s.timer.running, false); assert.deepEqual(s.timer, before.timer); assert.deepEqual(s.journal, before.journal);
    checks.push('Explicit pause survives red/orange hide without added usage or restart');

    await seed(); await command('toggle'); await page.clock.runFor(1250);
    const sleepAt = await now(); await command('sleep', { timestamp: sleepAt });
    s = await snapshot(); assert.equal(s.timer.running, true); assert.equal(seconds(s), 1.25);
    await page.clock.fastForward(60000); s = await snapshot();
    assert.equal(s.timer.running, true); assert.equal(seconds(s), 1.25); assert.equal(journalSeconds(s), 1.25);
    await command('sleep', { timestamp: sleepAt });
    const wakeAt = await now(); await command('wake', { timestamp: wakeAt });
    await page.clock.runFor(1750); s = await snapshot();
    assert.equal(s.timer.running, true); assert.equal(seconds(s), 3); assert.equal(journalSeconds(s), 3);
    assert.equal(s.workRest.continuousSeconds, 3);
    assert.equal(s.journal.entries.length, 2, 'Sleep separates records across the uncounted gap');
    const rows = [...s.journal.entries].sort((a, b) => a.startMs - b.startMs);
    assert.equal(rows[0].endMs, sleepAt); assert.equal(rows[1].startMs, wakeAt);
    await command('sleep', { timestamp: sleepAt }); await command('wake', { timestamp: wakeAt });
    await page.clock.runFor(1000); s = await snapshot(); assert.equal(seconds(s), 4);
    checks.push('A running timer excludes 60 seconds of simulated sleep, resumes with separate records, and ignores duplicate callbacks');

    await seed(); await command('sleep', { timestamp: await now() });
    await page.clock.fastForward(60000); await command('wake', { timestamp: await now() });
    await page.clock.runFor(2000); s = await snapshot();
    assert.equal(s.timer.running, false); assert.equal(seconds(s), 0); assert.equal(journalSeconds(s), 0);
    checks.push('A timer paused before simulated sleep remains paused after wake');

    for (const stop of ['pause', 'rest', 'close']) {
      await seed(); await command('toggle'); await page.clock.runFor(1000);
      await command('sleep', { timestamp: await now() }); await page.clock.fastForward(30000);
      if (stop === 'close') await page.locator('.widget-close').click(); else await command(stop);
      await page.clock.fastForward(30000); await command('wake', { timestamp: await now() });
      await page.clock.runFor(1000); s = await snapshot();
      const retainedSeconds = stop === 'rest' ? 1 : 0;
      assert.equal(s.timer.running, false); assert.equal(seconds(s), retainedSeconds); assert.equal(journalSeconds(s), retainedSeconds);
      assert.equal(s.workRest.continuousSeconds, retainedSeconds);
      assert.equal(s.workRest.resting, stop === 'rest');
      checks.push(`A ${stop} command during sleep prevents restart and credits no sleep; explicit pause/close discard the short run while internal rest pause retains it`);
    }

    await seed(); await command('toggle'); await page.clock.runFor(1000);
    const sequenceFirst = await now();
    await command('sleep', { timestamp: sequenceFirst, id: 1 });
    await page.clock.fastForward(2000); await command('wake', { timestamp: await now(), id: 1 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 2);
    // The same sequence is stale even if a repeated delivery carries a new date.
    await command('sleep', { timestamp: await now(), id: 1 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 3);
    const sequenceSecond = await now(); await command('sleep', { timestamp: sequenceSecond, id: 2 });
    await page.clock.fastForward(2000); await command('wake', { timestamp: await now(), id: 1 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 3, 'Old wake cannot release a newer sleep hold');
    await command('sleep', { timestamp: await now(), id: 2 });
    await command('wake', { timestamp: await now(), id: 2 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 4);
    checks.push('Monotonic sleep IDs reject repeated sessions and mismatched wake cannot end the current hold');

    await seed(); await command('toggle'); await page.clock.runFor(1000);
    const beforeRollback = await now();
    await command('sleep', { timestamp: beforeRollback, id: 1 });
    await page.clock.fastForward(2000); await command('wake', { timestamp: await now(), id: 1 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 2);
    await page.clock.setSystemTime(beforeRollback - 3600000);
    await command('sleep', { timestamp: await now(), id: 2 });
    await page.clock.fastForward(5000); s = await snapshot();
    assert.equal(seconds(s), 2, 'A new sleep session is recognized even after wall time moves backward');
    await command('wake', { timestamp: await now(), id: 1 });
    await page.clock.runFor(1000); assert.equal(seconds(await snapshot()), 2);
    await command('wake', { timestamp: await now(), id: 2 });
    await page.clock.runFor(1000); s = await snapshot();
    assert.equal(s.timer.running, true); assert.equal(seconds(s), 3);
    checks.push('A new sleep ID after wall-clock rollback still excludes sleep and resumes only on its matching wake');

    await seed(); await command('toggle'); const delayedStart = await now();
    const delayedViews = await deliverAfterGap(62000, 62000, [
      { action: 'sleep', detail: { timestamp: delayedStart + 1500, id: 1 } },
      { action: 'wake', detail: { timestamp: delayedStart + 60000, id: 1 } }
    ]);
    assert.equal(delayedViews[0].focusUsedSeconds, 1.5);
    s = await snapshot(); assert.equal(s.timer.running, true); assert.equal(seconds(s), 3.5);
    await page.clock.runFor(1000); s = await snapshot(); assert.equal(seconds(s), 4.5);
    assert.equal(journalSeconds(s), 4.5);
    checks.push('Delayed sleep/wake before any intervening advance count only pre-sleep and post-wake time');

    await seed(); await command('toggle'); const beforeForward = await now();
    await deliverAfterGap(3600000, 1000, [
      { action: 'sleep', detail: { timestamp: beforeForward + 3600000, id: 1 } }
    ]);
    s = await snapshot(); assert.equal(s.timer.running, true); assert.equal(seconds(s), 1);
    assert.equal(journalSeconds(s), 1, 'A wall-clock edit must not invent a recorded hour');
    const forwardWake = (await now()) + 60000;
    await deliverAfterGap(60000, 60000, [{ action: 'wake', detail: { timestamp: forwardWake, id: 1 } }]);
    assert.equal(seconds(await snapshot()), 1);
    await page.clock.runFor(1000); s = await snapshot();
    assert.equal(seconds(s), 2); assert.equal(journalSeconds(s), 2);
    checks.push('A one-hour wall-clock jump with only one monotonic second cannot charge an hour before sleep');

    await seed(14400); await command('sleep', { timestamp: await now() });
    await page.clock.fastForward(60000); await command('wake', { timestamp: await now() }); await command('toggle');
    s = await snapshot(); assert.equal(s.timer.focusLocked, true); assert.equal(s.timer.running, false); assert.equal(seconds(s), 14400);
    checks.push('Sleep/wake cannot unlock an exhausted allowance');

    await seed(14399.5); await command('toggle'); const nearLimit = await now();
    await command('sleep', { timestamp: nearLimit, id: 1 });
    await deliverAfterGap(61000, 61000, [{ action: 'wake', detail: { timestamp: nearLimit + 60000, id: 1 } }]);
    s = await snapshot(); assert.equal(s.timer.running, false); assert.equal(s.timer.focusLocked, true); assert.equal(seconds(s), 14400);
    assert.equal(journalSeconds(s), 0.5, 'Only the remaining allowance after wake is credited');
    checks.push('Delayed wake stops exactly at the remaining allowance without charging the sleep gap');

    await seed(); const boundary = (await snapshot()).timer.cycleEndMs;
    await page.clock.setSystemTime(boundary - 1000); await seed(); await command('toggle'); await page.clock.runFor(250);
    await command('sleep', { timestamp: await now() }); await page.clock.fastForward(2000);
    await command('wake', { timestamp: await now() }); await page.clock.runFor(1000); s = await snapshot();
    assert.equal(s.timer.cycleStartMs, boundary); assert.equal(s.timer.running, false); assert.equal(seconds(s), 0);
    assert.equal(s.timer.focusLocked, false); assert.equal(journalSeconds(s), 0.25);
    checks.push('Sleep across daily refresh resets the allowance, preserves prior records and leaves the new cycle paused');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
