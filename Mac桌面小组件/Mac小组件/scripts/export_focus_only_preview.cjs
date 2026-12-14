// Reproducible 1.19 previews. Fresh browser, fixed clock, synthetic records only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-28T12:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 const result=[],errors=[];
 try{
  const page=await browser.newPage({viewport:{width:920,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'});
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  async function fixture(focus){
   await page.evaluate(async focus=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();
    timer.task='整理阅读笔记';timer.focusUsedSeconds=focus;
    const journal=new AttentionTaskJournal.Journal(undefined,now);
    if(focus) journal.credit({task:'整理阅读笔记',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-focus*1000,endMs:now,seconds:focus});
    journal.stop();journal.remember('整理阅读笔记',now);
    const demo={privateContent:{timer,journal:journal.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:new AttentionWorkRest.Tracker(undefined,now).serialize(),appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
    window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },focus);
   await page.reload();await page.evaluate(()=>document.activeElement?.blur());
  }
  async function shot(suffix,selector='#attention-timer'){
   const file=path.join(ROOT,`素材库/时钟类型/留白-1.19${suffix}.png`);
   await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});
   result.push(file);
  }
  await fixture(0);
  assert.equal(await page.locator('.dial-time').textContent(),'4:00');
  assert.equal(await page.locator('.dial-phase').count(),0);
  assert.equal((await page.locator('#attention-timer').boundingBox()).width,506);
  await shot('');
  await page.locator('.manual-add-launcher').click();
  await page.locator('#manual-start').fill('2026-11-28T08:00');
  await page.locator('#manual-end').fill('2026-11-28T12:00');
  assert.match(await page.locator('.manual-entry-preview').textContent(),/本次 4 小时 · 计入专注额度 4 小时/);
  assert.equal(await page.locator('#manual-phase').count(),0);
  await shot('-四小时补记','.manual-entry-dialog');
  await page.locator('.manual-entry-cancel').click();
  await fixture(14400);
  assert.equal(await page.locator('.dial-time').textContent(),'0:00');
  assert(await page.locator('.timer-switch').isDisabled());
  await shot('-专注已用完');
  await page.locator('.activity-launcher').click();
  assert.equal(await page.locator('.analysis-task-row').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.dataset.seconds),0)),14400);
  assert.equal(await page.locator('[data-analysis=recovery]').count(),0);
  await shot('-时间记录','.analysis-panel');
  assert.deepEqual(errors,[]);console.log(JSON.stringify(result,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
