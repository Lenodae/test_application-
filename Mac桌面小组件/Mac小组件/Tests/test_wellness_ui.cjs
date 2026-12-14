const openLocalState = require('./open_local_state.cjs');
const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py. Browser dependencies follow test_manual_ui.cjs.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const BASE = new Date('2026-11-26T12:00:00+08:00');

(async () => {
  const browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
  const errors = [];
  let checks = 0;
  try {
    const page = await browser.newPage({viewport:{width:720,height:1100}, colorScheme:'light', timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({time:BASE});
    await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const click = selector => page.locator(selector).click();
    const saved = () => page.evaluate(() => window.attentionNative.whenStateSaved());
    const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
    const snapshot = async () => {await page.evaluate(() => window.attentionNative.command('snapshot')); await saved(); return state();};
    const insights = async () => {
      await openLocalState(page);
    };
    const reviewDue = async () => {
      if (await page.locator('.rest-start').isVisible()) return;
      await insights();
      assert.equal(await page.locator('.insight-rest-start').textContent(), '查看提醒');
      await click('.insight-rest-start');
      assert(await page.locator('.rest-start').isVisible());
    };
    const seed = async ({continuous=0, ratings=[], restSeconds=null, focusSeconds=0, showActivity=true} = {}) => {
      await page.evaluate(async ({continuous, ratings, restSeconds, focusSeconds, showActivity}) => {
        const now = Date.now();
        const t = new AttentionTimerCore.Timer(undefined, now), timer = t.serialize();
        timer.task = '隔离测试任务'; timer.focusUsedSeconds = focusSeconds;
        const w = new AttentionWorkRest.Tracker(undefined, now); w.tick(now, continuous);
        if (restSeconds !== null) w.startRest(now - restSeconds * 1000);
        const r = new AttentionInsights.Ratings({version:1,ratings:ratings.map((row,index) => ({id:`sample-${index}`,state:row.state,atMs:now + row.offset,continuousSeconds:1200}))}, now);
        const demo = {privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer, journal:new AttentionTaskJournal.Journal(undefined,now).serialize(),
          ratings:r.serialize(now),workRest:w.serialize(), appearance:AttentionTimerAppearance.defaults(),
          stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,
          recordOptions:{historyEnabled:true,showActivity,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
      }, {continuous,ratings,restSeconds,focusSeconds,showActivity});
      await page.reload();
    };
    const passed = message => {checks++; console.log('PASS', message);};

    await seed(); await insights();
    assert(await page.locator('#analysis-actions').isVisible());
    assert.equal(await page.locator('#analysis-insights-view, .state-chart').count(), 0);
    assert.equal(await page.locator('[data-rating]').count(), 0);
    assert.equal(await page.locator('.focus-rating-slot').count(), 0);
    assert(await page.locator('.forecast-entry-fields').isHidden());
    assert(await page.locator('.rating-history').isHidden());
    const geometry = await page.locator('.insights-scroll').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
    assert(geometry.scroll<=geometry.width+1);
    passed('empty local state offers no instant or time-slot self-ratings and fits its panel');

    const day = 24*3600000;
    await seed({ratings:[{offset:-3*day,state:'smooth'},{offset:-2*day,state:'smooth'},
      {offset:-day,state:'smooth'},{offset:-day+60000,state:'smooth'},{offset:0,state:'smooth'}]});
    await insights();
    assert.equal(await page.locator('[data-rating]').count(),0);
    await click('.rating-history summary');
    assert.equal(await page.locator('.rating-row').count(), 5);
    await page.locator('.rating-row button').first().click(); await saved();
    assert.equal((await state()).ratings.ratings.length, 4);
    assert.equal(await page.locator('.insight-prediction').count(),0);
    assert.match(await page.locator('.rating-feedback').textContent(), /已删除/);
    await page.reload(); await insights();
    assert.equal((await state()).ratings.ratings.length, 4);
    assert.equal(await page.locator('.rating-row').count(),4);
    passed('legacy self-rating deletion persists without restoring retired rating inputs');

    await seed({continuous:2999,focusSeconds:2999});
    assert(await page.locator('.rest-banner').isHidden());
    await click('.timer-switch'); await page.clock.runFor(1000);
    let s = await snapshot();
    assert(await page.locator('.rest-banner').isVisible());
    assert.equal(s.workRest.continuousSeconds, 3000);
    assert.equal(s.timer.running, true, 'a reminder does not stop the current timer');
    await reviewDue();
    assert.equal((await snapshot()).timer.running, true, 'reviewing the reminder from analysis preserves timing');
    await click('.rest-snooze'); await saved(); s = await state();
    assert.equal(s.workRest.nextReminderSeconds, 3600);
    assert.equal(s.timer.running, true);
    assert(await page.locator('.rest-banner').isHidden());
    await page.clock.fastForward(599000); await snapshot();
    assert(await page.locator('.rest-banner').isHidden());
    await page.clock.runFor(1000); s = await snapshot();
    assert(await page.locator('.rest-banner').isVisible());
    assert.equal(s.workRest.continuousSeconds, 3600);
    passed('50-minute reminder preserves work and snoozes for ten more recorded minutes');

    await reviewDue(); await click('.rest-start'); await saved(); s = await state();
    assert.equal(s.workRest.resting, true); assert.equal(s.timer.running, false);
    assert(await page.locator('.rest-resume').isHidden());
    await page.clock.fastForward(120000); await page.reload();
    assert.match(await page.locator('.rest-title').textContent(), /休息/);
    s = await snapshot(); assert.equal(s.workRest.resting,true); assert.equal(s.workRest.restSeconds,120);
    await click('.rest-details summary'); await click('.rest-resume'); await saved(); s=await state();
    assert.equal(s.workRest.continuousSeconds,3600); assert.equal(s.workRest.resting,false);
    assert.equal(s.timer.running,false); assert(await page.locator('.rest-banner').isVisible());
    passed('explicit rest persists across reload and ending before five minutes keeps accumulated work');

    await reviewDue(); await click('.rest-start'); await saved();
    await page.clock.fastForward(300000); s=await snapshot();
    assert.match(await page.locator('.rest-title').textContent(), /已满 5 分钟/);
    assert.equal(s.workRest.continuousSeconds,0);
    assert.equal(s.timer.running,false); assert.equal(s.workRest.resting,true);
    assert(await page.locator('.rest-resume').isHidden());
    await page.evaluate(()=>document.activeElement?.blur());await page.mouse.move(0,0);await page.clock.runFor(9000);
    s=await snapshot();assert.equal(s.workRest.resting,true);assert.equal(s.timer.running,false);
    assert.equal(s.workRest.nextReminderSeconds,3000);assert(await page.locator('.rest-banner').isHidden());
    await click('.timer-switch');await saved();s=await state();assert.equal(s.workRest.resting,false);assert.equal(s.timer.running,true);
    await page.evaluate(()=>window.attentionNative.command('pause'));await saved();
    passed('a five-minute rest resets accumulation, quietly hides and lets the main switch resume explicitly');

    await seed({continuous:1200,showActivity:false});
    assert(await page.locator('.activity-entry').isHidden());
    await click('.settings-button'); await click('[data-page="records"]');
    await page.locator('#show-activity').check(); await click('.save-button'); await saved();
    await click('.activity-launcher'); await click('.insights-launcher');
    assert(await page.locator('#analysis-actions').isVisible());
    const beforeRestFailure = await state();
    await page.evaluate(() => {
      window.__normalWellnessSave = window.openai.setWidgetState.bind(window.openai);
      window.openai.setWidgetState = () => new Promise((resolve,reject) => {window.__rejectWellnessSave=reject;});
    });
    await click('.insight-rest-start');
    assert(await page.locator('.insight-rest-start').isDisabled());
    assert.deepEqual((await state()).workRest, beforeRestFailure.workRest, 'pending rest has not committed its state');
    await page.evaluate(() => {
      window.openai.setWidgetState = window.__normalWellnessSave;
      window.__rejectWellnessSave(new Error('isolated early-rest save rejection'));
    });
    await saved();
    assert.deepEqual((await state()).workRest, beforeRestFailure.workRest);
    assert.equal((await state()).timer.running, false);
    assert(await page.locator('.insight-rest-start').isEnabled());
    assert(await page.locator('.rating-feedback').isVisible());
    assert.match(await page.locator('.rating-feedback').textContent(), /休息设置未保存/);
    passed('early rest rejected save rolls back persisted rest and allows retry');
    await click('.insight-rest-start'); await saved(); s=await state();
    assert.equal(s.workRest.resting,true); assert.equal(s.timer.running,false);
    passed('restoring the hidden activity bar gives access to local state and early rest');

    await seed({continuous:3000,focusSeconds:3000});
    await reviewDue(); await click('.timer-switch'); await saved();
    await page.evaluate(() => {
      window.__normalWellnessSave = window.openai.setWidgetState.bind(window.openai);
      window.openai.setWidgetState = () => new Promise((resolve,reject) => {window.__rejectWellnessSave=reject;});
    });
    await reviewDue(); await click('.rest-snooze');
    await page.clock.runFor(5000);
    await page.evaluate(() => {
      window.openai.setWidgetState = window.__normalWellnessSave;
      window.__rejectWellnessSave(new Error('isolated delayed snooze save rejection'));
    });
    await saved(); s=await snapshot();
    assert.equal(s.workRest.continuousSeconds,3005, 'work credited while snooze waits must survive rollback');
    assert.equal(s.workRest.nextReminderSeconds,3000, 'failed snooze restores the previous threshold');
    assert.equal(s.timer.focusUsedSeconds,3005);
    assert.equal(s.timer.running,true);
    assert(await page.locator('.rest-banner').isVisible());
    passed('delayed snooze rejection retains newly credited seconds while rolling back only its threshold');

    await seed({continuous:60,focusSeconds:12600});
    await click('.timer-switch'); await saved(); await click('.daily-focus-launcher');
    await page.evaluate(() => {
      window.__normalWellnessSave = window.openai.setWidgetState.bind(window.openai);
      window.openai.setWidgetState = () => new Promise((resolve,reject) => {window.__rejectWellnessSave=reject;});
    });
    await click('.forecast-record');
    await page.clock.runFor(2000);
    let live = await page.evaluate(() => window.attentionNative.command('toggle'));
    assert.equal(live.running,false, 'the native shortcut command can pause during a pending rating save');
    live = await page.evaluate(() => window.attentionNative.command('toggle'));
    assert.equal(live.running,false, 'pending save blocks a new start');
    await page.clock.runFor(2000);
    await page.evaluate(() => {
      window.openai.setWidgetState = window.__normalWellnessSave;
      window.__rejectWellnessSave(new Error('isolated rating save rejection after shortcut pause'));
    });
    await saved(); s=await snapshot();
    assert.equal(s.timer.running,false); assert.equal(s.timer.focusUsedSeconds,12600);
    assert.equal(s.workRest.continuousSeconds,60); assert.equal(s.focusForecast.entries.length,0);
    assert.equal(s.journal.entries.length,0, 'A rejected rating save cannot restore the cancelled two-second run');
    passed('a pending self-rating save permits short-run cancellation; rejecting the rating preserves previous focus use without restoring cancelled usage');

    await seed({continuous:14400,focusSeconds:14400});
    assert(await page.locator('.timer-switch').isDisabled());assert(await page.locator('.dial-time').isDisabled());
    assert.equal(await page.locator('.dial-time').textContent(),'0:00');
    const lockedState=await state();
    await page.evaluate(()=>window.attentionNative.command('toggle'));s=await snapshot();
    assert.deepEqual(s.timer,lockedState.timer);assert.deepEqual(s.workRest,lockedState.workRest);
    await reviewDue(); await click('.rest-start');await saved();s=await state();
    assert.equal(s.timer.running,false);assert.equal(s.workRest.resting,true);
    await page.clock.fastForward(120000); s=await snapshot();
    assert.equal(s.timer.recoveryUsedSeconds,0,'explicit rest must not fabricate budget recovery usage');
    assert.equal(s.workRest.restSeconds,120);
    assert.equal(s.workRest.continuousSeconds,14400, 'short explicit rest preserves prior work accumulation');
    await click('.rest-details summary'); await click('.rest-resume'); await saved(); s=await state();
    assert.equal(s.timer.running,false); assert.equal(s.workRest.resting,false);
    assert.equal(s.workRest.continuousSeconds,14400);
    await reviewDue(); await click('.rest-start'); await saved();
    await page.clock.fastForward(300000); s=await snapshot();
    assert.equal(s.workRest.continuousSeconds,0); assert.equal(s.workRest.restSeconds,300);
    assert(await page.locator('.rest-resume').isHidden());
    await page.evaluate(()=>document.activeElement?.blur());await page.mouse.move(0,0);await page.clock.runFor(9000);s=await snapshot();
    assert(await page.locator('.rest-banner').isHidden());
    assert.equal(s.timer.running,false); assert.equal(s.workRest.resting,true);assert.equal(s.timer.focusLocked,true);
    assert.equal(s.timer.focusUsedSeconds,14400);assert.equal(s.timer.recoveryUsedSeconds,0);
    assert.equal(await page.locator('.dial-time').textContent(),'0:00');assert(await page.locator('.timer-switch').isDisabled());
    passed('locked main timing cannot start, while independent short and complete rests remain available without changing recorded use');

    assert.deepEqual(errors,[], 'the browser emitted no page errors');
    console.log(`Passed ${checks} wellness UI groups.`);
  } finally {await browser.close();}
})().catch(error => {console.error(error);process.exit(1);});
