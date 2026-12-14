const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py. Uses only isolated browser example data.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const BASE = new Date('2026-11-26T22:00:00+08:00');

(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
  const errors = []; let checks = 0;
  try {
    const page = await browser.newPage({viewport:{width:720,height:1100},colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(7000); page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE}); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const click = selector => page.locator(selector).click();
    const saved = () => page.evaluate(()=>window.attentionNative.whenStateSaved());
    const state = () => page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
    const view = () => page.evaluate(()=>new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer,Date.now()).view());
    const passed = label => {checks++; console.log('PASS',label);};
    const seed = async (focusSeconds = 182*60) => {
      await page.evaluate(async focusSeconds => {
        const now=Date.now(),t=new AttentionTimerCore.Timer(undefined,now),timer=t.serialize();
        timer.task='保持当前任务'; timer.focusUsedSeconds=focusSeconds;
        const journal=new AttentionTaskJournal.Journal(undefined,now);
        journal.credit({task:'原有记录',phase:'focus',cycleStartMs:timer.cycleStartMs,
          startMs:Date.parse('2026-11-26T17:00:00+08:00'),endMs:Date.parse('2026-11-26T17:00:00+08:00')+focusSeconds*1000,seconds:focusSeconds});
        journal.stop();journal.remember('原有记录',now);
        const ratings=new AttentionInsights.Ratings(undefined,now);ratings.record('normal',600,now);
        const workRest=new AttentionWorkRest.Tracker(undefined,now);workRest.tick(now,600);
        const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer,journal:journal.serialize(),ratings:ratings.serialize(now),workRest:workRest.serialize(),
          appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},
          selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
      }, focusSeconds);
      await page.reload();
      assert.equal((await view()).focusRemainingSeconds,240*60-focusSeconds);
      assert.equal((await view()).recoveryRemainingSeconds,0);
    };
    const openManual = async () => {
      if(await page.locator('.analysis-panel').isHidden()) await click('.manual-add-launcher');
      else await click('.analysis-add');
      await saved(); assert(await page.locator('.manual-entry-overlay').isVisible());
    };
    const fill = async (task,start,end) => {
      await page.locator('#manual-task').fill(task);
      await page.locator('#manual-start').fill(start);
      await page.locator('#manual-end').fill(end);
      assert.equal(await page.locator('#manual-phase').count(),0,'manual history always records focus');
    };
    const submit = () => page.locator('.manual-entry-dialog').evaluate(form=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    const saveManual = async () => {await click('.manual-entry-save');await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await saved();};
    const accountingSnapshot = source => ({timer:source.timer,journal:source.journal,ratings:source.ratings,workRest:source.workRest});

    await seed(240*60-(28*60+35.4));await openManual();
    await fill('秒级额度预览','2026-11-26T08:00','2026-11-26T08:30');
    assert.match(await page.locator('.manual-entry-preview').textContent(),/本次 30 分钟 · 计入专注额度 28 分钟 35 秒 · 超额 1 分钟 25 秒/,
      'non-minute allocations show seconds and sum to the full interval');
    assert(await page.locator('.manual-entry-save').isVisible());
    assert(await page.locator('.manual-entry-overlay').evaluate(overlay=>{
      const outer=overlay.getBoundingClientRect(),form=overlay.querySelector('.manual-entry-dialog').getBoundingClientRect(),save=overlay.querySelector('.manual-entry-save').getBoundingClientRect();
      return form.left>=outer.left && form.right<=outer.right && form.top>=outer.top && form.bottom<=outer.bottom
        && save.left>=form.left && save.right<=form.right && save.top>=form.top && save.bottom<=form.bottom;
    }),'the second-level preview and save button fit inside the normal-width overlay');
    await click('.manual-entry-cancel');await saved();

    for(const [minutes,end] of [[270,'2026-11-26T12:30'],[210,'2026-11-26T11:30']]) {
      await seed();const before=await state();await openManual();
      const task=`补记${minutes}分钟`;
      await fill(task,'2026-11-26T08:00',end);
      assert.match(await page.locator('.manual-entry-preview').textContent(),/计入专注额度 58 分钟 · 超额/);
      assert.doesNotMatch(await page.locator('.manual-entry-preview').textContent(),/秒/,'whole-minute previews retain their previous formatting');
      assert.doesNotMatch(await page.locator('.manual-entry-preview').textContent(),/最多可补专注/,'remaining budget is not a cap on actual history');
      await saveManual();
      let s=await state(),v=await view();
      assert.equal(s.timer.focusUsedSeconds,(182+minutes)*60);
      assert.equal(s.timer.manualFocusUsedSeconds,minutes*60);
      assert.equal(s.timer.recoveryUsedSeconds,0);
      assert.equal(s.timer.task,'保持当前任务');assert.equal(s.timer.running,false);
      assert.equal(v.usedSeconds,(182+minutes)*60);
      assert.equal(v.budgetUsedSeconds,240*60);
      assert.equal(v.focusRemainingSeconds,0);
      assert.equal(v.recoveryRemainingSeconds,0);
      assert.equal(v.remainingSeconds,0);
      assert.equal(v.focusOverBudgetSeconds,(minutes-58)*60);
      assert.equal(v.overBudgetSeconds,(minutes-58)*60);
      assert.equal(v.phase,'exhausted');
      assert.equal(v.focusLocked,true,'over-budget history locks further focus for this cycle');
      assert.equal(await page.locator('.ring-adjust').getAttribute('aria-disabled'),'true');
      assert(await page.locator('.status-choice').evaluateAll(buttons=>buttons.every(button=>button.disabled)));
      const slider=await page.locator('.ring-adjust').evaluate(element=>Object.fromEntries(
        ['min','max','now'].map(key=>[key,Number(element.getAttribute(`aria-value${key}`))])));
      assert(slider.min<=slider.max && slider.now>=slider.min && slider.now<=slider.max,
        'actual use beyond the budget must not invert the ring slider range');
      assert.equal(await page.locator('.dial-time').textContent(),'0:00');
      assert(await page.locator('.usage-overage').isVisible());
      assert.equal(Number(await page.locator('.usage-overage').getAttribute('data-seconds')),v.overBudgetSeconds);
      assert.match(await page.locator('.usage-overage').textContent(),/超/);
      assert.deepEqual(s.workRest,before.workRest,'historical manual entries must not fabricate continuous work or rest');
      assert.deepEqual(s.ratings,before.ratings,'historical entries must not fabricate self-ratings');
      assert(await page.locator('.rest-banner').isHidden());
      assert.equal(s.journal.recent[0].text,task);
      const entry=s.journal.entries.find(row=>row.task===task);
      assert.equal(entry.focusSeconds,minutes*60);assert.equal(entry.recoverySeconds,0);
      assert.equal(entry.endMs-entry.startMs,minutes*60000);
      for(const [range,count] of [['today',24],['week',7],['month',30]]) {
        await page.locator('#analysis-range').selectOption(range);
        assert.equal(await page.locator('.timeline-bucket').count(),count);
        const totals=await page.locator('.timeline-bucket').evaluateAll(bars=>bars.reduce((sum,bar)=>({
          mac:sum.mac+Number(bar.dataset.macSeconds),manual:sum.manual+Number(bar.dataset.manualSeconds)
        }),{mac:0,manual:0}));
        assert.equal(totals.mac,182*60);assert.equal(totals.manual,minutes*60);
        assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),(182+minutes)*60);
      }
      await page.locator('#heading-records').scrollIntoViewIfNeeded();await click('.record-search-button');
      const record=page.locator('.analysis-record').filter({has:page.locator(`.record-delete-button[data-record-id="${entry.id}"]`)});
      assert.match(await record.locator('.analysis-record-duration').textContent(),minutes===270?/4 小时 30 分钟/:/3 小时 30 分钟/);
      await page.reload();await click('.activity-launcher');
      s=await state();v=await view();
      assert.equal(s.timer.focusUsedSeconds,(182+minutes)*60);
      assert.equal(s.journal.entries.find(row=>row.id===entry.id).focusSeconds,minutes*60);
      assert.equal(v.remainingSeconds,0);assert.equal(v.overBudgetSeconds,(minutes-58)*60);
      passed(`${minutes}-minute manual entry is fully saved despite 58-minute focus balance; overage, charts and reload agree`);

      if(minutes===270) {
        await page.locator('#heading-records').scrollIntoViewIfNeeded();await click('.record-search-button');
        await click(`.record-delete-button[data-record-id="${entry.id}"]`);await click('.record-delete-confirm');
        await page.locator('.record-delete-overlay').waitFor({state:'hidden'});await saved();
        s=await state();v=await view();
        assert(!s.journal.entries.some(row=>row.id===entry.id));
        assert.equal(s.timer.focusUsedSeconds,182*60);assert.equal(s.timer.manualFocusUsedSeconds,0);assert.equal(v.overBudgetSeconds,0);assert.equal(v.remainingSeconds,58*60);assert.equal(s.timer.focusLocked,false);assert.equal(s.timer.running,false);
        assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),182*60);
        await page.reload();assert.equal((await state()).timer.focusUsedSeconds,182*60);
        passed('deleting an over-budget record refunds its complete use and unlocks the remaining allowance');
      }
    }

    await seed();await openManual();await fill('失败重试的长补记','2026-11-26T08:00','2026-11-26T12:30');
    const beforeFailure=accountingSnapshot(await state());
    await page.evaluate(()=>{
      window.__normalManualOverageSave=window.openai.setWidgetState.bind(window.openai);
      window.openai.setWidgetState=()=>new Promise((resolve,reject)=>{window.__rejectManualOverageSave=reject;});
    });
    await click('.manual-entry-save');
    assert(await page.locator('.manual-entry-save').isDisabled());
    assert.deepEqual(accountingSnapshot(await state()),beforeFailure);
    assert.equal(await page.locator('.manual-entry-overlay').getAttribute('aria-busy'),'true');
    await page.evaluate(()=>{
      window.openai.setWidgetState=window.__normalManualOverageSave;
      window.__rejectManualOverageSave(new Error('isolated over-budget manual save rejection'));
    });
    await page.locator('.manual-entry-error').waitFor({state:'visible'});await saved();
    assert.deepEqual(accountingSnapshot(await state()),beforeFailure);
    assert.match(await page.locator('.manual-entry-error').textContent(),/未保存/);
    await saveManual();
    let s=await state();assert.equal(s.timer.focusUsedSeconds,452*60);
    assert.equal(s.journal.recent[0].text,'失败重试的长补记');
    assert.deepEqual(s.workRest,beforeFailure.workRest);assert.deepEqual(s.ratings,beforeFailure.ratings);
    passed('delayed or rejected long-entry save is atomic for usage, details, input history, ratings and rest; retry succeeds');

    const preserved=accountingSnapshot(await state());
    for(const [label,start,end,error] of [
      ['重叠','2026-11-26T09:00','2026-11-26T09:30',/重叠/],
      ['未来','2026-11-26T21:30','2026-11-26T22:30',/过去/],
      ['反向时间','2026-11-26T16:00','2026-11-26T15:00',/有效/],
      ['缺失时间','','2026-11-26T15:00',/有效/],
      ['越过周期','2026-11-26T03:00','2026-11-26T04:00',/今天|周期/]
    ]) {
      await openManual();await fill(label,start,end);await submit();
      await page.locator('.manual-entry-error').waitFor({state:'visible'});
      assert.match(await page.locator('.manual-entry-error').textContent(),error);
      await click('.manual-entry-cancel');await saved();
      assert.deepEqual(accountingSnapshot(await state()),preserved);
    }
    await openManual();await fill('非法日历日期','2026-11-26T14:00','2026-11-26T15:00');
    await page.locator('#manual-start').evaluate(input=>{input.value='2026-02-30T14:00';});
    await submit();await page.locator('.manual-entry-error').waitFor({state:'visible'});
    assert.match(await page.locator('.manual-entry-error').textContent(),/有效/);
    await click('.manual-entry-cancel');await saved();
    assert.deepEqual(accountingSnapshot(await state()),preserved);
    passed('overlap, future, reversed, missing, invalid-calendar and out-of-cycle intervals still fail without mutations');

    assert.deepEqual(errors,[],'the browser emitted no page errors');
    console.log(`Passed ${checks} manual-overage UI groups.`);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
