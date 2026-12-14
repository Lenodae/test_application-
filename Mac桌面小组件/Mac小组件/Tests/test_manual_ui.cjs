const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py. Optional PLAYWRIGHT_MODULE and PLAYWRIGHT_CHANNEL configure the test browser.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
 try {
 const page=await browser.newPage({viewport:{width:720,height:900},colorScheme:'light',timezoneId:'Asia/Shanghai'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(() => {
  const OriginalDate=Date,fixed=Date.parse('2026-11-26T12:00:00+08:00');
  window.Date=class extends OriginalDate {constructor(...args){super(...(args.length ? args : [fixed]));}static now(){return fixed;}};
 });
 await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
 const click=s=>page.locator(s).click(),state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent))),saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
 await page.evaluate(async()=>{
  const now=Math.floor(Date.now()/60000)*60000,t=new AttentionTimerCore.Timer(undefined,now),s=t.serialize(),j=new AttentionTaskJournal.Journal(undefined,now);
  j.credit({task:'Mac示例',phase:'focus',cycleStartMs:s.cycleStartMs,startMs:now-180*60000,endMs:now-150*60000,seconds:1800});j.stop();s.task='保持当前任务';s.focusUsedSeconds=1800;
  window.__testNow=now;
  const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',atMs:now}]},timer:s,journal:j.serialize(),appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
  window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
 });
 const testNow=await page.evaluate(()=>window.__testNow);await page.reload();
 const local=ms=>new Date(ms+8*3600000).toISOString().slice(0,16);
 const fill=async(task,start,end)=>{await page.locator('#manual-task').fill(task);await page.locator('#manual-start').fill(local(testNow+start*60000));await page.locator('#manual-end').fill(local(testNow+end*60000));};
 const submit=()=>page.locator('.manual-entry-dialog').evaluate(form=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 await click('.manual-add-launcher');await saved();assert(await page.locator('.manual-entry-overlay').isVisible());await fill('纸质阅读',-120,-90);await click('.manual-entry-save');await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await saved();
 let s=await state();assert.equal(s.timer.task,'保持当前任务');assert.equal(s.timer.focusUsedSeconds,3600);assert.equal(s.timer.manualFocusUsedSeconds,1800);assert.equal(s.journal.entries.filter(x=>x.source==='manual').length,1);assert.equal(await page.locator('.dial-time').textContent(),'3:00');
 await click('.analysis-add');await saved();await fill('失败后重试',-80,-70);const before=await state();
 await page.evaluate(()=>{window.__normalSave=window.openai.setWidgetState.bind(window.openai);window.openai.setWidgetState=state=>new Promise((resolve,reject)=>{window.__rejectManual=reject;});});
 await click('.manual-entry-save');assert(await page.locator('.manual-entry-save').isDisabled());assert.deepEqual((await state()).timer,before.timer);assert.deepEqual((await state()).journal,before.journal);assert.equal(await page.locator('.manual-entry-overlay').getAttribute('aria-busy'),'true');
 await page.evaluate(()=>{window.openai.setWidgetState=window.__normalSave;window.__rejectManual(new Error('isolated manual save rejection'));});await page.locator('.manual-entry-error').waitFor({state:'visible'});await saved();assert.deepEqual((await state()).timer,before.timer);assert.deepEqual((await state()).journal,before.journal);
 await click('.manual-entry-save');await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await saved();s=await state();assert.equal(s.timer.focusUsedSeconds,4200);assert.equal(s.timer.manualFocusUsedSeconds,2400);assert.equal(s.timer.running,false);assert.equal(s.timer.task,'保持当前任务');
 const validState=await state();
 for(const [task,start,end,pattern] of [['重叠',-100,-80,/重叠/],['未来',-10,10,/过去/],['跨周期',-510,-480,/过去/]]){
  await click('.analysis-add');await saved();await fill(task,start,end);await submit();await page.locator('.manual-entry-error').waitFor({state:'visible'});assert.match(await page.locator('.manual-entry-error').textContent(),pattern);await click('.manual-entry-cancel');await saved();assert.deepEqual((await state()).timer,validState.timer);assert.deepEqual((await state()).journal,validState.journal);
 }
 for(const [range,count] of [['week',7],['month',30]]){
  await page.locator('#analysis-range').selectOption(range);assert.equal(await page.locator('.timeline-bucket').count(),count);
  const values=await page.locator('.timeline-bucket').evaluateAll(es=>es.reduce((a,e)=>[a[0]+Number(e.dataset.macSeconds),a[1]+Number(e.dataset.manualSeconds)],[0,0]));
  assert.equal(values[0],1800);assert.equal(values[1],2400);assert.equal(values[0]+values[1],await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)));
 }
 await page.locator('#heading-records').scrollIntoViewIfNeeded();await click('.record-search-button');const manualID=(await state()).journal.entries.find(x=>x.task==='纸质阅读').id;await click('.record-delete-button[data-record-id="'+manualID+'"]');await click('.record-delete-confirm');await page.locator('.record-delete-overlay').waitFor({state:'hidden'});await saved();s=await state();assert.equal(s.timer.focusUsedSeconds,2400);assert.equal(s.timer.manualFocusUsedSeconds,600);assert(!s.journal.entries.some(x=>x.id===manualID));assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),2400);
 await click('.record-browser-close');await click('.analysis-close');await page.locator('.ring-adjust').focus();await page.keyboard.press('ArrowDown');await click('.ring-allow');await saved();const dragged=await state();assert(dragged.timer.activeSettings.budgetMinutes<240);assert.equal(dragged.timer.focusUsedSeconds,2400);
 await click('.activity-launcher');assert(await page.locator('.budget-reconcile').isVisible());await click('.budget-reconcile');await saved();s=await state();assert.equal(s.timer.activeSettings.budgetMinutes,240);assert.equal(s.timer.focusUsedSeconds,2400);assert.equal(s.timer.task,'保持当前任务');assert(await page.locator('.budget-reconcile').isHidden());
 await page.reload();s=await state();assert.equal(s.timer.focusUsedSeconds,2400);assert.equal(s.timer.manualFocusUsedSeconds,600);assert(!s.journal.entries.some(x=>x.id===manualID));assert.equal(s.timer.task,'保持当前任务');
 await page.evaluate(async()=>{
  const now=Date.now(),t=new AttentionTimerCore.Timer(undefined,now),s=t.serialize(),j=new AttentionTaskJournal.Journal(undefined,now);
  s.cycleStartMs=now-25*3600000;s.cycleEndMs=now+3600000;s.settings.resetTime='13:00';s.activeSettings.resetTime='13:00';s.focusUsedSeconds=1800;s.task='26小时刷新过渡周期';
  j.credit({task:s.task,phase:'focus',cycleStartMs:s.cycleStartMs,startMs:now-30*60000,endMs:now,seconds:1800});j.stop();
  const previous=window.openai.widgetState.privateContent;
  window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:{...previous,timer:s,journal:j.serialize()}}}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
 });
 await page.reload();await click('.activity-launcher');await page.locator('#analysis-range').selectOption('today');assert.equal(await page.locator('.timeline-bucket').count(),26);
 const longCycleSum=await page.locator('.timeline-bucket').evaluateAll(es=>es.reduce((a,e)=>a+Number(e.dataset.macSeconds)+Number(e.dataset.manualSeconds),0));
 assert.equal(longCycleSum,1800);assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),longCycleSum,'non-24h cycle summaries and chart use the same end boundary');
 assert.deepEqual(errors,[]);console.log('Passed manual success, delayed/rejected ACK atomicity, retry, overlap/future/cycle validation, task preservation, weekly and monthly daily totals, deletion with refund, ring reconciliation, reload and 26-hour refresh-cycle agreement.');
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
