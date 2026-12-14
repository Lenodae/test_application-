const openLocalState = require('./open_local_state.cjs');
const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Isolated browser checks; run prepare_web.py first. Never reads personal state.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-30T20:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 const errors=[];let checks=0;
 try {
  const page=await browser.newPage({viewport:{width:720,height:1100},colorScheme:'light',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
  const click=s=>page.locator(s).click(),saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
  const state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
  const snapshot=async()=>{await page.evaluate(()=>window.attentionNative.command('snapshot'));await saved();return state();};
  const insights=async()=>{await openLocalState(page);if(!await page.locator('.forecast-card').evaluate(el=>el.open))await click('.forecast-card summary');};
  const passed=label=>{checks++;console.log('PASS',label);};
  const seed=async({sample='empty',used=3600,selected='green',locked=false,current=false}={})=>{
   await page.evaluate(async({sample,used,selected,locked,current})=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='隔离示例';timer.focusUsedSeconds=used;timer.focusLocked=locked;
    const entries=[],day=86400000;
    if(sample==='enough')for(const [index,color] of ['green','orange','yellow','red'].entries())for(let n=1;n<=3;n++){
      const start=timer.cycleStartMs-(index*3+n)*day;
      entries.push({id:`forecast-${index}-${n}`,state:color,outcome:'enough',cycleStartMs:start,cycleEndMs:start+day,focusSeconds:[150,105,80,35][index]*60,atMs:start+16*3600000});
    }
    if(current)entries.push({id:'forecast-current',state:selected,outcome:'enough',cycleStartMs:timer.cycleStartMs,cycleEndMs:timer.cycleEndMs,focusSeconds:used,atMs:now});
    const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer,journal:new AttentionTaskJournal.Journal(undefined,now).serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:new AttentionWorkRest.Tracker(undefined,now).serialize(),appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:selected,ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},...(sample==='legacy'?{}:{focusForecast:{version:1,entries}})}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },{sample,used,selected,locked,current});await page.reload();
  };
  const delaySave=()=>page.evaluate(()=>{window.__originalForecastSave=window.openai.setWidgetState.bind(window.openai);window.openai.setWidgetState=value=>new Promise((resolve,reject)=>{window.__pendingForecast={value,resolve,reject};});});
  const finishSave=async success=>{await page.evaluate(async success=>{const p=window.__pendingForecast;window.openai.setWidgetState=window.__originalForecastSave;if(success){await window.__originalForecastSave(p.value);p.resolve();}else p.reject(new Error('isolated save rejection'));},success);await saved();};

  await seed({sample:'legacy',selected:'red',used:12600});await insights();
  assert.equal(await page.locator('[data-forecast-state]').count(),4);assert.equal((await state()).focusForecast.entries.length,0);
  assert.match(await page.locator('.forecast-table').textContent(),/样本不足/);assert(await page.locator('.forecast-apply').isDisabled());
  assert(await page.locator('.forecast-record').isEnabled());assert.equal(await page.locator('.forecast-state').inputValue(),'red','current state is the initial daily-label suggestion');
  const geometry=await page.locator('.insights-scroll').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));assert(geometry.scroll<=geometry.width+1);
  passed('legacy data has four honest empty states, safe preselection and no horizontal overflow');

  await click('.forecast-record');await saved();
  let s=await state();assert.equal(s.focusForecast.entries.length,1);assert.equal(s.focusForecast.entries[0].state,'red');assert.equal(s.focusForecast.entries[0].outcome,'ongoing');assert.equal(s.focusForecast.entries[0].focusSeconds,12600);
  assert.equal(await page.locator('.forecast-confirm').count(),0);await page.reload();await insights();assert.equal((await state()).focusForecast.entries.length,1);assert.match(await page.locator('[data-forecast-state=red]').textContent(),/0 \/ 3 天/);
  await click('.forecast-record');await saved();assert.equal((await state()).focusForecast.entries.length,1);assert.match(await page.locator('[data-forecast-state=red]').textContent(),/0 \/ 3 天/);
  passed('instant review stores, reloads and replaces one cycle without training final-day prediction');

  await seed({sample:'enough'});await insights();
  for(const [color,budget] of Object.entries({green:150,orange:105,yellow:80,red:35})){
    const cells=await page.locator(`[data-forecast-state=${color}] td`).allTextContents();assert.equal(cells[3],`${budget} 分钟`);assert.match(cells[2],/3 天/);
  }
  const before=await state();await delaySave();await click('.forecast-apply');
  assert(await page.locator('.forecast-apply').isDisabled());assert.deepEqual((await state()).stateMinutes,before.stateMinutes);assert.deepEqual((await state()).timer,before.timer);
  assert.equal((await page.evaluate(()=>window.attentionNative.command('toggle'))).running,false,'native start blocked while save pending');
  assert(await page.locator('.analysis-content').evaluate(el=>el.inert));await page.locator('.analysis-add').evaluate(el=>el.click());assert(await page.locator('.manual-entry-overlay').isHidden(),'manual entry blocked while forecast application waits');
  await finishSave(false);assert.deepEqual((await state()).stateMinutes,before.stateMinutes);assert.deepEqual((await state()).timer,before.timer);assert.match(await page.locator('.forecast-feedback').textContent(),/未能保存/);
  passed('apply waits for ACK and rejects atomically without allowing a new timer start');

  await click('.forecast-apply');await saved();s=await state();assert.deepEqual(s.stateMinutes,{green:150,orange:105,yellow:80,red:35});assert.equal(s.timer.settings.budgetMinutes,150);assert.deepEqual(s.timer.activeSettings,before.timer.activeSettings);assert.equal(s.timer.focusUsedSeconds,before.timer.focusUsedSeconds);assert.equal(s.timer.focusLocked,before.timer.focusLocked);assert.equal(s.timer.running,false);
  await page.reload();await insights();assert(await page.locator('.forecast-undo').isEnabled());await click('.forecast-undo');await saved();s=await state();assert.deepEqual(s.stateMinutes,before.stateMinutes);assert.equal(s.timer.settings.budgetMinutes,240);assert.equal(s.timer.focusUsedSeconds,3600);assert.equal(s.forecastUndo,null);
  passed('application changes only future defaults and survives reload; undo restores prior defaults');

  await click('.forecast-apply');await saved();await page.evaluate(async()=>{const value=JSON.parse(JSON.stringify(window.openai.widgetState));value.privateContent.stateMinutes.red=50;value.privateContent.writer='isolated-manual-edit';window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:value}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();});await page.reload();await insights();assert(await page.locator('.forecast-undo').isDisabled());assert.equal((await state()).stateMinutes.red,50);
  passed('undo cannot overwrite a later independent budget edit');

  await seed({sample:'enough',used:14400,locked:true});await insights();await click('.forecast-apply');await saved();s=await state();assert.equal(s.timer.focusLocked,true);assert.equal(s.timer.focusUsedSeconds,14400);assert.equal(s.timer.activeSettings.budgetMinutes,240);assert.equal(s.timer.settings.budgetMinutes,150);assert(await page.locator('.timer-switch').isDisabled());await click('.forecast-undo');await saved();s=await state();assert.equal(s.timer.focusLocked,true);assert.equal(s.timer.focusUsedSeconds,14400);
  passed('apply and undo preserve exhausted-day lock and all used time');

  await seed({current:true});await insights();await page.evaluate(()=>window.attentionNative.command('toggle'));await page.clock.runFor(1000);s=await snapshot();assert.equal(s.focusForecast.entries.length,0);assert(await page.locator('.forecast-record').isDisabled());await page.evaluate(()=>window.attentionNative.command('toggle'));await snapshot();await page.reload();assert.equal((await state()).focusForecast.entries.length,0);
  passed('resumed timing invalidates the same-cycle completed sample and prevents recording while running');

  await seed({current:true});await click('.manual-add-launcher');await saved();
  let failureNow=await page.evaluate(()=>Date.now());const localFailure=ms=>new Date(ms+8*3600000).toISOString().slice(0,16);
  await page.locator('#manual-task').fill('失败补记');await page.locator('#manual-start').fill(localFailure(failureNow-120*60000));await page.locator('#manual-end').fill(localFailure(failureNow-90*60000));
  const beforeManualFailure=await state();await delaySave();await click('.manual-entry-save');assert.deepEqual((await state()).focusForecast,beforeManualFailure.focusForecast);await finishSave(false);await page.locator('.manual-entry-error').waitFor({state:'visible'});assert.deepEqual((await state()).focusForecast,beforeManualFailure.focusForecast);assert.deepEqual((await state()).timer,beforeManualFailure.timer);await click('.manual-entry-cancel');await saved();await page.reload();assert.deepEqual((await state()).focusForecast,beforeManualFailure.focusForecast);
  passed('rejected manual save retains the confirmed sample and usage after reload');

  await seed({current:true});await click('.manual-add-launcher');await saved();
  const now=await page.evaluate(()=>Date.now()),local=ms=>new Date(ms+8*3600000).toISOString().slice(0,16);
  await page.locator('#manual-task').fill('隔离补记');await page.locator('#manual-start').fill(local(now-120*60000));await page.locator('#manual-end').fill(local(now-90*60000));await click('.manual-entry-save');await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await saved();s=await state();assert.equal(s.timer.focusUsedSeconds,5400);assert.equal(s.focusForecast.entries.length,0);
  passed('manual additions invalidate the completed sample when real day usage changes');

  await seed({sample:'enough'});await insights();await click('.forecast-history summary');const beforeDelete=await state();await page.locator('.forecast-series-row button').first().click();await saved();s=await state();assert.equal(s.focusForecast.entries.length,11);assert.equal(s.timer.focusUsedSeconds,beforeDelete.timer.focusUsedSeconds);assert.deepEqual(s.stateMinutes,beforeDelete.stateMinutes);assert.match(await page.locator('[data-forecast-state=green]').textContent(),/样本不足/);
  passed('deleting a sample recomputes sufficiency without refunding usage or changing budgets');

  await seed({sample:'enough',current:true});await insights();await click('.forecast-apply');await saved();const cycleBefore=(await state()).timer.cycleStartMs;const reset=(await state()).timer.cycleEndMs;await page.clock.fastForward(reset-await page.evaluate(()=>Date.now())+1000);s=await snapshot();assert(s.timer.cycleStartMs>cycleBefore);assert.equal(s.timer.activeSettings.budgetMinutes,150);assert.equal(s.timer.focusUsedSeconds,0);assert.equal(s.timer.running,false);assert.equal(s.focusForecast.entries.length,13);assert(await page.locator('.forecast-entry-fields').isHidden(),'fresh day has no immediate review');
  passed('daily rollover activates future defaults while retaining past samples and closing the fresh-day form');
  // Hide the analysis panel and resume only two seconds before a refresh.
  // The last credited slice must invalidate the old day even if rollover is in the same tick.
  const nextReset=(await state()).timer.cycleEndMs;await page.clock.fastForward(nextReset-await page.evaluate(()=>Date.now())-2000);await seed({current:true});
  const lastCycle=(await state()).timer.cycleStartMs;await page.evaluate(()=>window.attentionNative.command('toggle'));await page.clock.runFor(3000);s=await snapshot();assert(s.timer.cycleStartMs>lastCycle);assert.equal(s.focusForecast.entries.length,0);assert.equal(s.timer.running,false);
  passed('final seconds credited with hidden analysis invalidate the old sample across rollover');

  // A successful manual save may finish just after reset; its old-cycle sample
  // cannot be reintroduced by a follow-up persistence snapshot.
  const followingReset=(await state()).timer.cycleEndMs;await page.clock.fastForward(followingReset-await page.evaluate(()=>Date.now())-2000);await seed({current:true});await click('.manual-add-launcher');await saved();
  const delayedNow=await page.evaluate(()=>Date.now());await page.locator('#manual-task').fill('跨刷新补记');await page.locator('#manual-start').fill(localFailure(delayedNow-120*60000));await page.locator('#manual-end').fill(localFailure(delayedNow-90*60000));await delaySave();await click('.manual-entry-save');await page.clock.runFor(3000);await finishSave(true);await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});s=await snapshot();assert.equal(s.focusForecast.entries.length,0);assert.equal(s.timer.focusUsedSeconds,0);await page.reload();assert.equal((await state()).focusForecast.entries.length,0);
  passed('manual ACK across daily reset never revives the old completed sample');

  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,checks,pageErrors:errors}));
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
