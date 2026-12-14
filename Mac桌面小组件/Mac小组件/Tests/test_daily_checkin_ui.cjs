const openLocalState = require('./open_local_state.cjs');
// Daily check-in regression checks use an isolated browser and synthetic data only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-30T10:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 const errors=[];let checks=0;
 try {
  const page=await browser.newPage({viewport:{width:506,height:1100},colorScheme:'light',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const click=s=>page.locator(s).click(),saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
  const reviewDue=async()=>{
   await openLocalState(page);
   assert.equal(await page.locator('.insight-rest-start').textContent(),'查看提醒');
   await click('.insight-rest-start');assert(await page.locator('.rest-snooze').isVisible());
  };
  const state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
  const snapshot=async()=>{await page.evaluate(()=>window.attentionNative.command('snapshot'));await saved();return state();};
  const passed=label=>{checks++;console.log('PASS',label);};
  const seed=async({dayStatus=null,sleep=8,feeling='good',minutes=50,used=0,continuous=0,locked=false,theme='light',skin='classic',forecast=false}={})=>{
   await page.evaluate(async ({dayStatus,sleep,feeling,minutes,used,continuous,locked,theme,skin,forecast})=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='隔离问候示例';timer.focusUsedSeconds=used;timer.focusLocked=locked;
    const rest=new AttentionWorkRest.Tracker(undefined,now);rest.tick(now,continuous);
    const appearance={...AttentionTimerAppearance.defaults(),theme,skin};
    const date=new Date(now),day=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    const entries=dayStatus?[{day,status:dayStatus,sleepHours:dayStatus==='completed'?sleep:null,feeling:dayStatus==='completed'?feeling:null,reminderMinutes:minutes,mode:'auto',atMs:now}]:[];
    const previous=timer.cycleStartMs-86400000;
    const demo={privateContent:{timer,journal:new AttentionTaskJournal.Journal(undefined,now).serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:rest.serialize(),appearance,stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},dailyCheckIn:{version:1,entries},focusForecast:{version:1,entries:forecast?[{id:'isolated-yesterday',state:'green',outcome:'enough',cycleStartMs:previous,cycleEndMs:timer.cycleStartMs,focusSeconds:3600,atMs:previous+3600000}]:[]}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },{dayStatus,sleep,feeling,minutes,used,continuous,locked,theme,skin,forecast});await page.reload();await snapshot();
  };
  const fill=async(sleep,feeling)=>{await page.locator('#daily-sleep').fill(String(sleep));await page.locator(`[name=daily-feeling][value=${feeling}]`).check();};
  const submit=async()=>{await click('.daily-checkin-save');await page.locator('.daily-checkin-overlay').waitFor({state:'hidden'});await saved();};
  const edit=async()=>{await page.setViewportSize({width:720,height:1100});await openLocalState(page);await click('.daily-checkin-edit');};
  const delaySave=()=>page.evaluate(()=>{window.__originalDailySave=window.openai.setWidgetState.bind(window.openai);window.openai.setWidgetState=value=>new Promise((resolve,reject)=>{window.__pendingDaily={value,resolve,reject};});});
  const finishSave=async success=>{await page.evaluate(async success=>{const p=window.__pendingDaily;window.openai.setWidgetState=window.__originalDailySave;if(success){await window.__originalDailySave(p.value);p.resolve();}else p.reject(new Error('isolated save rejection'));},success);await saved();};

  await seed();assert(await page.locator('.daily-checkin-overlay').isVisible());assert.equal(await page.locator('#daily-sleep').inputValue(),'');assert.equal(await page.locator('[name=daily-feeling]:checked').count(),0);
  await page.evaluate(()=>window.attentionNative.command('toggle'));assert.equal((await snapshot()).timer.running,false);
  await page.locator('.daily-checkin-save').evaluate(el=>el.click());assert(await page.locator('.daily-checkin-overlay').isVisible());assert.equal((await state()).dailyCheckIn.entries.length,0);
  await fill(25,'good');await page.locator('.daily-checkin-save').evaluate(el=>el.click());assert.equal((await state()).dailyCheckIn.entries.length,0);
  await fill(6.25,'good');await page.locator('.daily-checkin-save').evaluate(el=>el.click());assert.equal((await state()).dailyCheckIn.entries.length,0);
  passed('first use asks without fabricated defaults, validates hours and blocks native start');

  await seed();assert.equal(await page.locator('.daily-checkin-details,#daily-reminder,.daily-checkin-plan').count(),0);
  await page.locator('#daily-sleep').fill('7.5');await click('.daily-checkin-save');
  assert.equal(await page.locator('[name=daily-feeling]:checked').count(),0);assert(await page.evaluate(()=>document.activeElement?.name==='daily-feeling'));
  await page.keyboard.press('Space');assert.equal(await page.locator('[name=daily-feeling]:checked').inputValue(),'energized');
  await page.keyboard.press('ArrowRight');assert.equal(await page.locator('[name=daily-feeling]:checked').inputValue(),'good');assert.equal(await page.locator('[name=daily-feeling]:checked').count(),1);
  assert(await page.locator('#daily-beverage').isHidden());
  await page.locator('.daily-add-items summary').focus();await page.keyboard.press('Enter');
  await click('.daily-add-beverage');assert(await page.locator('#daily-beverage').isVisible());
  await page.locator('.daily-checkin-save').focus();await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement?.id),'daily-sleep');
  await page.keyboard.press('Shift+Tab');assert(await page.locator('.daily-checkin-save').evaluate(el=>el===document.activeElement));
  assert.equal((await state()).dailyCheckIn.entries.length,0);
  passed('feeling cards have no default answer; keyboard single-choice and disclosure focus stay inside the unsaved dialog');

  await seed({used:3600,continuous:1200,forecast:true});const before=await state();await fill(5.5,'good');assert.equal(await page.locator('.daily-checkin-plan').count(),0);
  await delaySave();await click('.daily-checkin-save');assert(await page.locator('.daily-checkin-save').isDisabled());assert(await page.locator('[name=daily-feeling]').evaluateAll(inputs=>inputs.every(input=>input.disabled)));assert.deepEqual((await state()).dailyCheckIn,before.dailyCheckIn);assert.equal((await page.evaluate(()=>window.attentionNative.command('toggle'))).running,false);
  await page.locator('.manual-add-launcher').evaluate(el=>el.click());assert(await page.locator('.manual-entry-overlay').isHidden());
  await finishSave(false);assert(await page.locator('.daily-checkin-overlay').isVisible());assert.match(await page.locator('.daily-checkin-error').textContent(),/保存|重试/);assert.equal(await page.locator('#daily-sleep').inputValue(),'5.5');assert.equal(await page.locator('[name=daily-feeling]:checked').inputValue(),'good');assert.deepEqual((await state()).dailyCheckIn,before.dailyCheckIn);
  await submit();let s=await state();assert.equal(s.dailyCheckIn.entries.length,1);assert.equal(s.dailyCheckIn.entries[0].sleepHours,5.5);assert.equal(s.dailyCheckIn.entries[0].reminderMinutes,25);assert.equal(s.workRest.reminderMinutes,25);assert.equal(s.workRest.continuousSeconds,1200);assert.equal(s.timer.running,false);assert.equal(s.timer.focusUsedSeconds,3600);assert.equal(s.timer.activeSettings.budgetMinutes,before.timer.activeSettings.budgetMinutes);assert.deepEqual(s.ratings,before.ratings);assert.deepEqual(s.focusForecast,before.focusForecast);assert.deepEqual(s.stateMinutes,before.stateMinutes);
  passed('ACK failure retains draft, blocks competing actions and retry changes only daily rhythm');

  await page.reload();await snapshot();assert(await page.locator('.daily-checkin-overlay').isHidden());await edit();assert.equal(await page.locator('#daily-sleep').inputValue(),'5.5');await fill(8,'energized');await submit();s=await state();assert.equal(s.dailyCheckIn.entries.length,1);assert.equal(s.workRest.reminderMinutes,50);await page.reload();assert(await page.locator('.daily-checkin-overlay').isHidden());
  await edit();await fill(4,'tired');await click('.daily-checkin-cancel');await saved();assert.equal((await state()).dailyCheckIn.entries[0].sleepHours,8);
  passed('same-day reload does not repeat; explicit editing replaces today and cancel preserves saved answer');

  await seed();assert.equal(await page.locator('.daily-checkin-skip').count(),0);
  const enter = page.getByRole('button',{name:'保存并进入留白'});
  assert.equal(await enter.textContent(),'↵');
  await fill(8,'good');await page.locator('[name=daily-feeling]:checked').press('Enter');
  await page.locator('.daily-checkin-overlay').waitFor({state:'hidden'});await saved();
  assert.equal((await state()).dailyCheckIn.entries[0].status,'completed');
  await seed({dayStatus:'skipped'});assert(await page.locator('.daily-checkin-overlay').isHidden());
  assert.equal((await state()).dailyCheckIn.entries[0].status,'skipped');
  passed('Return submits the completed form and existing skipped days still load');

  for(const [sleep,feeling,minutes] of [[5.5,'energized',25],[8,'exhausted',25],[6.5,'good',40],[8,'tired',40],[8,'good',50]]){
   await seed({continuous:minutes*60-1});await fill(sleep,feeling);await submit();s=await state();assert.equal(s.workRest.reminderMinutes,minutes);assert.equal(s.workRest.nextReminderSeconds,minutes*60);assert(await page.locator('.rest-banner').isHidden());await page.evaluate(()=>window.attentionNative.command('toggle'));await page.clock.runFor(2100);await snapshot();assert(await page.locator('.rest-banner').isVisible());assert.equal((await state()).timer.running,true);await page.evaluate(()=>window.attentionNative.command('toggle'));await snapshot();
  }
  passed('25, 40 and 50 minute choices change the real reminder boundary while preserving timer control');

  await seed({dayStatus:'completed',sleep:5.5,minutes:25,continuous:1500});await reviewDue();await click('.rest-snooze');await saved();const snoozed=(await state()).workRest.nextReminderSeconds;assert.equal(snoozed,2100);
  await edit();await fill(8,'good');await submit();assert.equal((await state()).workRest.nextReminderSeconds,snoozed);await page.reload();await snapshot();assert.equal((await state()).workRest.nextReminderSeconds,snoozed);
  passed('an explicit ten-minute snooze survives later rhythm changes and reload');

  await seed({dayStatus:'completed',sleep:8,minutes:50,continuous:3000});await reviewDue();await delaySave();await click('.rest-snooze');await finishSave(false);assert.equal((await state()).workRest.snoozed,false);
  await edit();await fill(5,'tired');await submit();assert.equal((await state()).workRest.nextReminderSeconds,1500);
  passed('a failed snooze rolls back its flag so a later shorter rhythm still takes effect');

  await seed({used:14400,locked:true});await fill(0,'exhausted');await submit();s=await state();assert.equal(s.timer.focusLocked,true);assert.equal(s.timer.focusUsedSeconds,14400);assert(await page.locator('.timer-switch').isDisabled());
  await edit();await fill(24,'energized');await submit();s=await state();assert.equal(s.dailyCheckIn.entries[0].mode,'auto');assert.equal(s.workRest.reminderMinutes,50);assert.equal(s.timer.focusLocked,true);
  passed('valid 0/24-hour boundaries and automatic rhythm preserve the exhausted-day lock');

  await page.clock.setSystemTime(new Date('2026-11-30T12:00:00+08:00'));await seed({dayStatus:'completed',sleep:8,minutes:50});const beforeRollback=(await state()).dailyCheckIn;
  await page.clock.setSystemTime(new Date('2026-11-30T11:00:00+08:00'));await page.reload();await snapshot();assert(await page.locator('.daily-checkin-overlay').isHidden());assert.deepEqual((await state()).dailyCheckIn,beforeRollback);
  await page.clock.setSystemTime(new Date('2026-11-29T11:00:00+08:00'));await snapshot();assert.deepEqual((await state()).dailyCheckIn,beforeRollback);await page.clock.setSystemTime(new Date('2026-11-30T13:00:00+08:00'));await page.reload();await snapshot();assert(await page.locator('.daily-checkin-overlay').isHidden());assert.deepEqual((await state()).dailyCheckIn,beforeRollback);
  passed('clock rollback and reload preserve confirmed answers without asking the same day again');

  await page.clock.setSystemTime(new Date('2026-11-30T23:59:59+08:00'));await seed({dayStatus:'skipped'});await page.locator('.task-editor').focus();await page.locator('.task-editor').evaluate(el=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));el.value='跨日中文草稿';el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'跨日中文草稿',isComposing:true}));});
  await page.clock.runFor(2000);assert(await page.locator('.daily-checkin-overlay').isHidden());assert.equal(await page.locator('.task-editor').inputValue(),'跨日中文草稿');await page.locator('.task-editor').evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'跨日中文草稿'})));await page.keyboard.press('Enter');await page.clock.runFor(250);await snapshot();assert.equal((await state()).timer.task,'跨日中文草稿');assert(await page.locator('.daily-checkin-overlay').isVisible());
  passed('midnight waits for Chinese composition and task submission without losing the draft');

  await page.clock.setSystemTime(new Date('2026-11-30T23:59:59+08:00'));await seed();await fill(6.5,'tired');await delaySave();await click('.daily-checkin-save');await page.clock.runFor(2000);await finishSave(true);await snapshot();
  assert(await page.locator('.daily-checkin-overlay').isVisible());assert.equal(await page.locator('#daily-sleep').inputValue(),'');assert.equal((await state()).dailyCheckIn.entries.length,1);assert.equal((await state()).dailyCheckIn.entries[0].day,'2026-11-30');assert.equal((await state()).workRest.reminderMinutes,50);
  passed('a save acknowledged after midnight keeps its original date and asks separately for the new day');

  // Midnight, not the existing 07:00 timer-budget boundary, defines a new greeting day.
  await page.clock.setSystemTime(new Date('2026-11-30T23:59:00+08:00'));await seed({dayStatus:'completed',sleep:5,minutes:25});const oldCycle=(await state()).timer.cycleStartMs;
  await page.evaluate(()=>window.attentionNative.command('toggle'));await page.clock.runFor(61000);s=await snapshot();assert.equal(s.timer.running,true);assert.equal(s.timer.cycleStartMs,oldCycle);assert(await page.locator('.daily-checkin-overlay').isHidden());assert.equal(s.workRest.reminderMinutes,50);
  await page.evaluate(()=>window.attentionNative.command('toggle'));await snapshot();assert(await page.locator('.daily-checkin-overlay').isVisible());await fill(7.5,'good');await submit();assert.equal((await state()).dailyCheckIn.entries.at(-1).day,'2026-12-01');
  passed('midnight restores default rhythm without interrupting active focus; pause shows the new day');

  await page.clock.setSystemTime(new Date('2026-12-01T06:59:00+08:00'));await seed({dayStatus:'completed',sleep:6.5,minutes:40,used:1200});const oldBudget=(await state()).timer.cycleStartMs;
  await page.clock.runFor(61000);s=await snapshot();assert(s.timer.cycleStartMs>oldBudget);assert.equal(s.timer.focusUsedSeconds,0);assert.equal(s.workRest.reminderMinutes,40);assert(await page.locator('.daily-checkin-overlay').isHidden());
  passed('07:00 budget refresh does not ask twice or discard today’s saved rhythm');

  for(const [theme,skin] of [['light','classic'],['dark','classic'],['light','blue-whale'],['dark','blue-whale']]) {
   await seed({theme,skin});await page.setViewportSize({width:506,height:760});await fill(6,'tired');
   const geometry=await page.locator('.daily-checkin-overlay').evaluate(el=>{const b=el.getBoundingClientRect();return {width:b.width,viewport:innerWidth,controls:['#daily-sleep','#daily-feeling','.daily-add-items summary','.daily-checkin-save'].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect();return {s,left:r.left,right:r.right,top:r.top,bottom:r.bottom,visible:e.getClientRects().length>0};}),cards:[...document.querySelectorAll('[name=daily-feeling]')].map(input=>{const label=input.closest('label'),r=label.getBoundingClientRect();return {width:r.width,height:r.height,reachable:label.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})};});
   assert(geometry.width<=geometry.viewport+1);for(const c of geometry.controls)assert(c.visible&&c.left>=0&&c.right<=506&&c.top>=0&&c.bottom<=760,JSON.stringify({theme,skin,...c}));
   for(const card of geometry.cards)assert(card.width>=44&&card.height>=44&&card.reachable,JSON.stringify({theme,skin,card}));
   await page.keyboard.press('Tab');assert(await page.locator('.daily-checkin-overlay').evaluate(el=>el.contains(document.activeElement)));
  }
  await page.setViewportSize({width:390,height:900});
  const narrow=await page.locator('[name=daily-feeling]').evaluateAll(inputs=>inputs.map(input=>{const r=input.closest('label').getBoundingClientRect();return {top:r.top,left:r.left,right:r.right};}));
  assert.equal(new Set(narrow.map(r=>Math.round(r.top))).size,2);assert(narrow.every(r=>r.left>=0&&r.right<=390));
  passed('classic and whale light/dark cards fit506px with reachable controls, and narrow layouts use two rows');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,checks,pageErrors:errors},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
