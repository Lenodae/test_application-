const openLocalState = require('./open_local_state.cjs');
const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py. All state is isolated browser test data.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-26T12:00:00+08:00');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  const errors=[];let checks=0;
  try{
    const page=await browser.newPage({viewport:{width:720,height:1100},colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const click=selector=>page.locator(selector).click();
    const state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
    const saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
    const snap=async()=>{await page.evaluate(()=>window.attentionNative.command('snapshot'));await saved();return state();};
    const view=()=>page.evaluate(()=>new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer,Date.now()).view());
    const passed=label=>{checks++;console.log('PASS',label);};
    const seed=async({budget=60,focus=0,recovery=0,legacy=false}={})=>{
      await page.clock.setSystemTime(BASE);
      await page.evaluate(async({budget,focus,recovery,legacy})=>{
        const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();
        timer.settings.budgetMinutes=budget;timer.activeSettings.budgetMinutes=budget;
        timer.task='隔离额度验证';timer.focusUsedSeconds=focus;timer.recoveryUsedSeconds=recovery;
        if(legacy){timer.version=1;timer.focusLocked=true;}
        const journal=new AttentionTaskJournal.Journal(undefined,now);
        if(focus>0){const start=now-(focus+3600)*1000;journal.credit({task:'已记录专注',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:start,endMs:start+focus*1000,seconds:focus});journal.stop();}
        const journalState=journal.serialize();
        if(recovery>0)journalState.entries.push({id:'legacy-rest-record',task:'旧版历史片段',phase:'recovery',cycleStartMs:timer.cycleStartMs,startMs:now-recovery*1000,endMs:now,focusSeconds:0,recoverySeconds:recovery,source:'mac'});
        const workRest=new AttentionWorkRest.Tracker(undefined,now);workRest.tick(now,600);
        const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer,journal:journalState,ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:workRest.serialize(),
          appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},
          selectedState:budget===60?'red':'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
      },{budget,focus,recovery,legacy});await page.reload();
    };
    const assertLocked=async()=>{
      assert.equal((await view()).focusLocked,true);
      assert(await page.locator('.status-choice').evaluateAll(buttons=>buttons.every(button=>button.disabled)));
      assert.equal(await page.locator('.ring-adjust').getAttribute('aria-disabled'),'true');
      assert.equal(await page.locator('.ring-adjust').getAttribute('tabindex'),'-1');
    };

    await seed({budget:240,focus:210*60,recovery:600,legacy:true});
    let migrated=await state(),migratedView=await view();
    assert.equal(migrated.timer.version,2);
    assert.equal(migrated.timer.focusUsedSeconds,210*60);
    assert.equal(migrated.timer.recoveryUsedSeconds,600);
    assert.equal(migratedView.usedSeconds,220*60);
    assert.equal(migratedView.focusRemainingSeconds,30*60);
    assert.equal(migratedView.focusLocked,false);
    assert(await page.locator('.timer-switch').isEnabled());
    assert.equal(await page.locator('.dial-time').textContent(),'0:30');
    await click('.activity-launcher');
    assert.equal(await page.locator('[data-analysis=recovery]').count(),0);
    assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),220*60);
    assert.equal(await page.locator('.focus-hour').evaluateAll(bars=>bars.reduce((sum,bar)=>sum+Number(bar.dataset.seconds),0)),210*60);
    await page.locator('#heading-records').scrollIntoViewIfNeeded();await click('.record-search-button');
    assert.match(await page.locator('.analysis-records').textContent(),/旧版历史片段/);
    assert.doesNotMatch(await page.locator('.analysis-panel').textContent(),/恢复/);
    await page.reload();migrated=await state();
    assert.equal(migrated.timer.version,2);assert.equal(migrated.timer.focusLocked,false);
    assert.equal(migrated.journal.entries.filter(row=>row.phase==='recovery').length,1);
    passed('legacy 210-minute lock migrates once to the full focus allowance while actual legacy records remain visible without a recovery category');

    await seed({budget:240,focus:239*60});
    assert.equal((await view()).focusRemainingSeconds,60);
    assert.equal((await view()).recoveryRemainingSeconds,0);
    assert.equal((await view()).phase,'focus');
    await click('.timer-switch');await page.clock.fastForward(60000);await snap();
    assert.equal((await state()).timer.focusUsedSeconds,240*60);await assertLocked();
    assert.equal((await view()).remainingSeconds,0);
    assert.equal((await state()).journal.entries.reduce((sum,row)=>sum+row.focusSeconds,0),240*60);
    await page.reload();
    assert.equal((await state()).journal.entries.reduce((sum,row)=>sum+row.focusSeconds,0),240*60,'a focus record longer than the old 210-minute limit survives reload');
    passed('all four hours are focus time, with immediate stop exactly at the full 240-minute limit');

    await seed({focus:59*60});
    assert.equal(await page.locator('.dial-phase,.dial-phase-title,.dial-phase-detail').count(),0);
    assert.equal((await view()).focusLocked,false);
    await click('.settings-button');await click('[data-page=refresh]');
    assert.equal(await page.locator('[data-summary=recovery]').count(),0);
    assert.doesNotMatch(await page.locator('.settings-panel').textContent(),/保留恢复|恢复额度|恢复剩余|包含半小时恢复|恢复与结束提示/);
    await click('.settings-close');
    await click('.timer-switch');await page.clock.fastForward(60000);let s=await snap();
    assert.equal(s.timer.focusUsedSeconds,3600);assert.equal(s.timer.running,false);await assertLocked();
    assert.equal(await page.locator('.dial-time').textContent(),'0:00');
    assert.equal(await page.locator('.dial-phase,.dial-phase-title,.dial-phase-detail').count(),0);
    assert(await page.locator('.timer-switch').isDisabled());assert(await page.locator('.dial-time').isDisabled());
    assert.doesNotMatch(await page.locator('.timer-dial').textContent(),/恢复剩余|开始恢复/);
    assert.equal((await view()).recoveryRemainingSeconds,0,'there is no reserved recovery allowance');
    assert.equal(s.timer.recoveryUsedSeconds,0);
    assert.equal(await page.evaluate(()=>window.openai.widgetState.modelContent.remainingMinutes),0);
    assert.equal(await page.locator('.timer-product').evaluate(element=>element.style.getPropertyValue('--pointer-angle')),'360deg');
    passed('reaching the focus limit pauses immediately, displays zero and leaves no text below the disabled main switch');

    const locked=await state();
    await page.evaluate(()=>{
      document.querySelector('[data-state=green]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
      const ring=document.querySelector('.ring-adjust');
      ring.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));
      ring.dispatchEvent(new PointerEvent('pointerdown',{pointerId:7,button:0,isPrimary:true,clientX:400,clientY:50,bubbles:true,cancelable:true}));
      ring.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,isPrimary:true,clientX:490,clientY:130,bubbles:true,cancelable:true}));
      ring.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,button:0,isPrimary:true,bubbles:true}));
      document.querySelector('.ring-allow').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    });s=await snap();
    assert.equal(s.timer.activeSettings.budgetMinutes,60);assert.equal(s.timer.focusUsedSeconds,locked.timer.focusUsedSeconds);
    assert.equal(s.selectedState,'red');assert.equal(s.ringDragConfirmed,false);
    assert(await page.locator('.ring-confirmation').isHidden());
    await click('.activity-launcher');assert(await page.locator('.budget-reconcile').isHidden());
    await page.locator('.budget-reconcile').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    await saved();assert.equal((await state()).timer.activeSettings.budgetMinutes,60);
    await page.reload();await assertLocked();
    passed('disabled state/ring, synthetic keyboard/pointer/confirm and reconciliation events cannot bypass a persisted lock');

    for(const recoveredSeconds of [0,600]){
      await seed({focus:3600,recovery:recoveredSeconds});const stopped=await state();
      await page.evaluate(()=>{
        window.attentionNative.command('toggle');
        document.querySelector('.timer-switch').dispatchEvent(new MouseEvent('click',{bubbles:true}));
        document.querySelector('.dial-time').dispatchEvent(new MouseEvent('click',{bubbles:true}));
      });await page.clock.runFor(2000);s=await snap();
      for(const key of ['timer','journal','ratings','workRest'])assert.deepEqual(s[key],stopped[key],`${key} remains unchanged after all locked start attempts`);
      assert.equal(await page.locator('.dial-time').textContent(),'0:00');
      assert.equal((await view()).recoveryRemainingSeconds,0);
      assert.equal(s.timer.recoveryUsedSeconds,recoveredSeconds,'legacy actual history remains preserved');
      await page.reload();await assertLocked();assert.equal(await page.locator('.dial-time').textContent(),'0:00');
      await click('.activity-launcher');assert.equal(await page.locator('.dial-time').textContent(),'0:00');
      await click('.analysis-close');await click('.settings-button');await click('[data-page=refresh]');
      assert.equal(await page.locator('[data-summary=recovery]').count(),0);await click('.settings-close');
    }
    passed('native toggle and synthetic main clicks cannot bypass focus lock; legacy actual usage survives without a recovery UI or allowance');

    await seed({focus:3600});
    await click('.settings-button');await click('[data-page=states]');
    await page.locator('[data-hours=red]').fill('4');await click('.save-button');await saved();
    s=await state();assert.equal(s.timer.settings.budgetMinutes,240);assert.equal(s.timer.activeSettings.budgetMinutes,60);
    await assertLocked();assert.equal((await view()).focusRemainingSeconds,0);
    await page.reload();await assertLocked();
    const nextReset=(await view()).nextResetMs,now=await page.evaluate(()=>Date.now());
    await page.clock.fastForward(nextReset-now+1000);s=await snap();
    assert.equal(s.timer.focusLocked,false);assert.equal(s.timer.activeSettings.budgetMinutes,240);assert.equal(s.timer.running,false);
    assert(await page.locator('.status-choice').evaluateAll(buttons=>buttons.every(button=>!button.disabled)));
    assert.equal(await page.locator('.ring-adjust').getAttribute('aria-disabled'),'false');
    assert.equal(await page.locator('.dial-phase,.dial-phase-title,.dial-phase-detail').count(),0);
    passed('changing a locked budget only updates the next cycle; refresh unlocks with the new default and stays paused');

    await seed();await page.locator('.ring-adjust').focus();await page.keyboard.press('ArrowUp');
    assert(await page.locator('.ring-confirmation').isVisible());
    await page.evaluate(()=>{
      const current=JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));delete current.writer;
      current.timer.focusUsedSeconds=3600;
      window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:current}}}}));
      document.querySelector('.ring-allow').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    });s=await snap();
    await assertLocked();assert(await page.locator('.ring-confirmation').isHidden());
    assert.equal(s.ringDragConfirmed,false);assert.equal(s.timer.activeSettings.budgetMinutes,60);
    passed('a focus limit arriving during first-drag confirmation cancels the pending adjustment safely');

    await seed({focus:3600,recovery:1800});await assertLocked();
    assert.equal(await page.locator('.dial-phase,.dial-phase-title,.dial-phase-detail').count(),0);
    assert(await page.locator('.timer-switch').isDisabled());assert(await page.locator('.dial-time').isDisabled());
    await page.evaluate(()=>window.attentionNative.command('toggle'));s=await snap();assert.equal(s.timer.running,false);
    const beforeHistory=await state();
    await click('.manual-add-launcher');
    await page.locator('#manual-task').fill('额度用完后的历史补记');
    const interval=await page.evaluate(()=>{const d=new Date(Date.now());d.setHours(8,0,0,0);const local=ms=>{const t=new Date(ms),p=n=>String(n).padStart(2,'0');return `${t.getFullYear()}-${p(t.getMonth()+1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;};return {start:local(d.getTime()),end:local(d.getTime()+600000)};});
    await page.locator('#manual-start').fill(interval.start);await page.locator('#manual-end').fill(interval.end);assert.equal(await page.locator('#manual-phase').count(),0);
    await click('.manual-entry-save');await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await saved();s=await state();
    assert.equal(s.timer.focusUsedSeconds,4200);assert.equal(s.timer.focusLocked,true);
    assert.deepEqual(s.workRest,beforeHistory.workRest);assert.equal(s.journal.entries.filter(row=>row.source==='manual').length,1);
    await openLocalState(page);assert(await page.locator('.insight-rest-start').isEnabled());
    await click('.insight-rest-start');await saved();s=await state();
    assert.equal(s.workRest.resting,true);assert.equal(s.timer.running,false);assert.equal(s.timer.focusLocked,true);
    await page.clock.fastForward(300000);assert(await page.locator('.rest-resume').isHidden());await page.clock.runFor(9000);s=await snap();assert.equal(s.workRest.resting,true);
    assert.equal(s.workRest.continuousSeconds,0);assert.equal(s.timer.focusLocked,true);assert.equal(s.timer.running,false);
    const beforeRestCommand=s.timer;
    await page.evaluate(()=>window.attentionNative.command('rest'));await saved();s=await state();
    assert.equal(s.workRest.resting,true);assert.deepEqual(s.timer,beforeRestCommand,'independent native rest remains available without starting budget timing');
    await page.evaluate(()=>window.attentionNative.command('toggle'));s=await snap();
    assert.equal(s.workRest.resting,true);assert.deepEqual(s.timer,beforeRestCommand,'blocked main toggle does not end an explicit rest');
    passed('full exhaustion blocks every timer start while preserving history viewing, over-budget manual entries and explicit rest');
    assert.deepEqual(errors,[]);console.log(`Passed ${checks} focus-limit UI groups.`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
