const openLocalState = require('./open_local_state.cjs');
const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Isolated browser checks for dismissing a rest prompt without changing rest.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-26T12:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 const errors=[];let checks=0;
 try{
  const page=await browser.newPage({viewport:{width:720,height:1100},timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
  const click=s=>page.locator(s).click(),saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
  const state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
  const snap=async()=>{await page.evaluate(()=>window.attentionNative.command('snapshot'));await saved();return state();};
  const keyState=s=>({timer:s.timer,journal:s.journal,ratings:s.ratings,workRest:s.workRest});
  const passed=s=>{checks++;console.log('PASS',s);};
  const reviewDue=async()=>{
   if(await page.locator('.rest-start').isVisible())return;
   await openLocalState(page);
   assert.equal(await page.locator('.insight-rest-start').textContent(),'查看提醒');
   await click('.insight-rest-start');
   assert(await page.locator('.rest-start').isVisible());
  };
  const seed=async({restSeconds=null,locked=false,theme='light',skin='classic'}={})=>{
   await page.evaluate(async({restSeconds,locked,theme,skin})=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();
    timer.task='示例任务';timer.focusUsedSeconds=locked?14400:3600;
    const journal=new AttentionTaskJournal.Journal(undefined,now);journal.remember('示例任务',now);
    journal.credit({task:'已有示例',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-7200000,endMs:now-7140000,seconds:60});journal.stop();
    const rest=new AttentionWorkRest.Tracker(undefined,now);rest.tick(now,3000);
    if(restSeconds!==null){rest.startRest(now-restSeconds*1000);rest.view(now);}
    const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer,journal:journal.serialize(),workRest:rest.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),
     appearance:{...AttentionTimerAppearance.defaults(),theme,skin},stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,
     recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
    window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },{restSeconds,locked,theme,skin});await page.reload();await page.mouse.move(0,0);assert.equal(await page.locator('.rest-banner').isVisible(),restSeconds===null||restSeconds<308);
  };
  await seed();const toastBefore=keyState(await snap());
  assert.equal((await page.locator('.rest-banner').innerText()).trim(),'注意休息了');
  assert(await page.locator('.rest-close').isHidden());assert(await page.locator('.rest-start').isHidden());assert(await page.locator('.rest-snooze').isHidden());
  await page.clock.runFor(4900);assert(await page.locator('.rest-banner').isVisible());
  await page.evaluate(()=>window.attentionNative.command('tick'));await page.clock.runFor(500);
  assert(await page.locator('.rest-banner').isHidden());assert.deepEqual(keyState(await snap()),toastBefore);
  await page.clock.runFor(10000);assert(await page.locator('.rest-banner').isHidden());
  passed('automatic reminder contains only one sentence and dismisses after five seconds plus fade without changing saved state or reappearing on ticks');

  await seed();await reviewDue();const before=keyState(await snap());await click('.rest-close');
  await page.clock.runFor(1000);assert(await page.locator('.rest-banner').isHidden());assert.deepEqual(keyState(await snap()),before);
  await page.evaluate(()=>window.attentionNative.command('toggle'));await saved();const startedRecent=(await state()).journal.recent;await page.clock.runFor(1000);await page.evaluate(()=>window.attentionNative.command('pause'));await saved();
  assert(await page.locator('.rest-banner').isHidden());let s=await state();assert.equal(s.timer.focusUsedSeconds,before.timer.focusUsedSeconds);assert.deepEqual(s.journal,{...before.journal,recent:startedRecent});assert.equal(s.workRest.continuousSeconds,before.workRest.continuousSeconds);assert.equal(s.workRest.resting,false);assert.equal(s.workRest.nextReminderSeconds,3000);
  passed('closing an explicitly reviewed due prompt keeps it hidden; cancelling a subsequent one-second run restores its usage without snoozing or starting rest');

  await seed();await reviewDue();await click('.rest-close');await page.evaluate(()=>window.attentionNative.command('toggle'));await saved();
  await openLocalState(page);
  assert.equal((await snap()).timer.running,true, 'opening local state from analysis preserves timing');
  const hiddenDueBefore=keyState(await snap());
  assert.equal(await page.locator('.insight-rest-start').textContent(),'查看提醒');await click('.insight-rest-start');
  assert(await page.locator('.analysis-panel').isHidden());assert(await page.locator('.rest-banner').isVisible());
  assert(await page.locator('.rest-close').evaluate(e=>e===document.activeElement));assert.deepEqual(keyState(await snap()),hiddenDueBefore);
  assert((await state()).timer.running);await click('.rest-snooze');await saved();s=await state();
  assert(!s.workRest.resting&&s.timer.running&&s.workRest.nextReminderSeconds===3600);
  passed('a dismissed due prompt can be reviewed without starting rest or pausing work, then explicitly snoozed');

  await seed({restSeconds:60,locked:true});const restingBefore=await snap();await click('.rest-close');await page.clock.runFor(1000);
  assert(await page.locator('.rest-banner').isHidden());await openLocalState(page);
  assert.equal(await page.locator('.insight-rest-start').textContent(),'查看休息');await click('.insight-rest-start');
  assert(await page.locator('.analysis-panel').isHidden());assert(await page.locator('.rest-banner').isVisible());
  assert(await page.locator('.rest-close').evaluate(e=>e===document.activeElement));s=await snap();
  assert.deepEqual(s.timer,restingBefore.timer);assert(s.workRest.resting&&s.workRest.restSeconds>=61);assert(s.timer.focusLocked);
  await click('.rest-resume');await saved();s=await state();assert(!s.workRest.resting&&!s.timer.running&&s.timer.focusLocked);
  passed('ongoing rest can be hidden, reopened from local state and ended without resetting rest or unlocking focus');

  await seed({restSeconds:299,locked:true});await click('.rest-close');await page.clock.runFor(1500);
  assert(await page.locator('.rest-banner').isHidden());assert((await snap()).timer.focusLocked);
  await page.clock.runFor(10000);await page.reload();assert(await page.locator('.rest-banner').isHidden());assert((await snap()).timer.focusLocked);
  passed('closing an ongoing rest suppresses its completion too; reloading an old completion stays quiet and locked');

  await seed();await reviewDue();await click('.rest-start');await saved();await page.mouse.move(0,0);
  assert((await state()).workRest.resting);assert(!(await state()).timer.running);
  await page.clock.fastForward(310000);assert(await page.locator('.rest-banner').isHidden());
  assert((await snap()).workRest.resting);assert(!(await state()).timer.running);
  passed('starting rest with the real button does not leave hidden focus that prevents automatic completion dismissal');

  await seed({restSeconds:120});
  assert.equal(await page.locator('.rest-details').evaluate(e=>e.open),false);
  assert(await page.locator('.rest-resume').isHidden());assert.match(await page.locator('.rest-countdown').textContent(),/3:00/);
  const compactHeight=await page.locator('.rest-banner').evaluate(e=>e.getBoundingClientRect().height);
  assert(compactHeight<=80,`ongoing rest fits a compact row (${compactHeight}px)`);
  const compactBefore=keyState(await snap());await click('.rest-details summary');
  assert(await page.locator('.rest-resume').isVisible());assert.deepEqual(keyState(await snap()),compactBefore);
  assert.match(await page.locator('.rest-description').textContent(),/点击休息.*计时/);
  await click('.rest-details summary');assert(await page.locator('.rest-resume').isHidden());
  passed('rest starts as a compact countdown; opening details changes no timer, journal or rest data');

  await seed({restSeconds:299});const completionBefore=await snap();
  await page.clock.runFor(1500);assert(await page.locator('.rest-banner').isVisible());
  assert.match(await page.locator('.rest-title').textContent(),/已满 5 分钟/);
  assert(await page.locator('.rest-resume').isHidden());
  await page.clock.runFor(8500);assert(await page.locator('.rest-banner').isHidden());
  s=await snap();assert.deepEqual(s.timer,completionBefore.timer);assert.deepEqual(s.journal,completionBefore.journal);assert.deepEqual(s.ratings,completionBefore.ratings);
  assert(s.workRest.resting&&!s.timer.running);assert.equal(s.workRest.continuousSeconds,0);assert(s.workRest.restSeconds>=309);
  await page.reload();assert(await page.locator('.rest-banner').isHidden());
  passed('completion appears briefly then hides across reload without starting work or changing budget/history');

  await seed({restSeconds:299});await page.locator('.rest-close').focus();await page.clock.runFor(10000);
  assert(await page.locator('.rest-banner').isVisible());assert(await page.locator('.rest-close').evaluate(e=>e===document.activeElement));
  await page.locator('.settings-button').focus();await page.clock.runFor(1000);assert(await page.locator('.rest-banner').isHidden());
  passed('completion waits while keyboard focus is inside and hides after focus leaves');

  await seed({restSeconds:299});await page.locator('.rest-banner').hover();await page.clock.runFor(10000);
  assert(await page.locator('.rest-banner').isVisible());await page.mouse.move(0,0);await page.clock.runFor(1000);
  assert(await page.locator('.rest-banner').isHidden());
  passed('completion does not remove hovered controls and hides after the pointer leaves');

  await seed({restSeconds:3600,locked:true});const staleBefore=await snap();
  await openLocalState(page);await click('.insight-rest-start');
  assert(await page.locator('.rest-banner').isVisible());assert.equal(await page.locator('.rest-details').evaluate(e=>e.open),true);
  assert(await page.locator('.rest-resume').isHidden());await page.locator('.settings-button').focus();await page.mouse.move(0,0);await page.clock.runFor(15000);
  assert(await page.locator('.rest-banner').isVisible());s=await snap();assert.deepEqual(s.timer,staleBefore.timer);assert.deepEqual(s.journal,staleBefore.journal);assert(s.workRest.resting&&s.timer.focusLocked);
  await click('.rest-close');assert(await page.locator('.rest-banner').isHidden());
  passed('an old completion is available on explicit review and stays until dismissed, without changing rest or lock');

  await seed({restSeconds:3600});const resumeBefore=await snap();await click('.timer-switch');await saved();s=await state();
  assert(s.timer.running&&!s.workRest.resting);assert.equal(s.timer.focusUsedSeconds,resumeBefore.timer.focusUsedSeconds);
  assert(await page.locator('.rest-banner').isHidden());await page.evaluate(()=>window.attentionNative.command('pause'));await saved();
  passed('the main switch continues directly after completed rest without an extra end-rest step');

  await seed();await reviewDue();await click('.settings-button');await page.locator('.settings-close').focus();await page.keyboard.press('Escape');assert(await page.locator('.rest-banner').isVisible());
  await click('.activity-launcher');await page.locator('.analysis-close').focus();await page.keyboard.press('Escape');assert(await page.locator('.rest-banner').isVisible());
  await page.locator('.ring-adjust').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Escape');assert(await page.locator('.rest-banner').isVisible());
  await click('.manual-add-launcher');await page.keyboard.press('Escape');assert(await page.locator('.manual-entry-overlay').isHidden());assert(await page.locator('.rest-banner').isVisible());
  await click('.analysis-close');await page.locator('.task-editor').click();assert(await page.locator('.task-history-list').isVisible());await page.keyboard.press('Escape');assert(await page.locator('.rest-banner').isVisible());
  await page.locator('.task-editor').evaluate(e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,keyCode:229,bubbles:true,cancelable:true})));
  assert(await page.locator('.rest-banner').isVisible());await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.press('Escape');
  assert(await page.locator('.rest-banner').isHidden());passed('Escape closes only the active layer, preserves IME and also dismisses an unfocused main-window prompt');

  await seed();await reviewDue();const beforeFailure=keyState(await snap());
  await page.evaluate(()=>{window.__normalSave=window.openai.setWidgetState.bind(window.openai);window.openai.setWidgetState=()=>new Promise((resolve,reject)=>window.__rejectSave=reject);});
  await click('.rest-start');assert(await page.locator('.rest-close').isDisabled());
  await page.locator('.rest-close').evaluate(e=>e.dispatchEvent(new MouseEvent('click',{bubbles:true})));await page.keyboard.press('Escape');assert(await page.locator('.rest-banner').isVisible());
  await page.evaluate(()=>{window.openai.setWidgetState=window.__normalSave;window.__rejectSave(new Error('isolated rest-save rejection'));});
  await page.waitForFunction(()=>document.querySelector('.wellness-message').textContent.includes('未保存'));await saved();
  assert(await page.locator('.rest-close').isEnabled());assert.deepEqual(keyState(await snap()),beforeFailure);await click('.rest-close');assert(await page.locator('.rest-banner').isHidden());
  passed('pending saves keep their feedback visible; failure restores closing with the original timer and rest state');

  await seed();await reviewDue();await click('.rest-close');await page.evaluate(()=>window.attentionNative.command('snooze'));await saved();assert.equal((await state()).workRest.nextReminderSeconds,3600);
  await page.evaluate(()=>window.attentionNative.command('toggle'));await page.clock.fastForward(601000);await page.evaluate(()=>window.attentionNative.command('pause'));await saved();
  assert(await page.locator('.rest-banner').isVisible());assert.equal((await state()).workRest.nextReminderSeconds,3600);
  passed('an explicitly postponed next reminder appears at its new threshold after the previous prompt was closed');
  for(const width of [506,320])for(const theme of ['light','dark'])for(const skin of ['classic','blue-whale']){
   await page.setViewportSize({width,height:1100});await seed({restSeconds:120,theme,skin});
   const geometry=await page.locator('.rest-banner').evaluate(banner=>{
    const b=banner.getBoundingClientRect();return{overflow:banner.scrollWidth>banner.clientWidth+1,controls:[...banner.querySelectorAll('.rest-close,.rest-details summary')].map(e=>{const r=e.getBoundingClientRect();return r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom&&r.width>0&&r.height>0;})};
   });assert(!geometry.overflow&&geometry.controls.every(Boolean),`rest controls fit ${width}/${theme}/${skin}`);
   await click('.rest-details summary');assert(await page.locator('.rest-resume').isVisible());
   await click('.rest-close');assert(await page.locator('.rest-banner').isHidden());
  }
  passed('compact rest controls remain usable in classic/whale light/dark themes at standard and narrow widths');
  assert.deepEqual(errors,[]);console.log(`Passed ${checks} rest-close UI groups.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
