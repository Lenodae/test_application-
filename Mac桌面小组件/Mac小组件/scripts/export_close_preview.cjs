// Reproducible 1.17 close-control previews, using isolated example data only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-26T12:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 const result=[],errors=[];
 try{
  const page=await browser.newPage({viewport:{width:506,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'});
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const seed=async(due=false)=>{
   await page.evaluate(async due=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();
    timer.task='整理阅读笔记';timer.focusUsedSeconds=3600;
    const journal=new AttentionTaskJournal.Journal(undefined,now);
    journal.credit({task:'阅读与整理',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-7200000,endMs:now-3600000,seconds:3600});journal.stop();journal.remember('整理阅读笔记',now);
    const rest=new AttentionWorkRest.Tracker(undefined,now);rest.tick(now,due?3000:600);
    const demo={privateContent:{timer,journal:journal.serialize(),workRest:rest.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),
     appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,
     recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
    window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },due);await page.reload();
  };
  const shot=async(suffix,selector,controls)=>{
   await page.evaluate(()=>document.activeElement?.blur());
   const geometry=await page.locator(selector).evaluate((element,selectors)=>{
    const box=element.getBoundingClientRect();
    return {width:box.width,height:box.height,controls:selectors.map(selector=>{
     const target=document.querySelector(selector),r=target.getBoundingClientRect();
     return {selector,visible:target.getClientRects().length>0,inside:r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom};
    })};
   },controls);
   assert(geometry.controls.every(c=>c.visible&&c.inside),`${suffix}: all controls must fit`);
   const file=path.join(ROOT,`素材库/时钟类型/留白-1.17${suffix}.png`);
   await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});result.push({file,...geometry});
  };
  await seed();await shot('','#attention-timer',['.timer-switch','.task-panel']);
  await page.locator('.ring-adjust').focus();await page.keyboard.press('ArrowDown');
  await shot('-调整关闭','#attention-timer',['.ring-close','.ring-cancel','.ring-allow']);await page.locator('.ring-close').click();
  await page.setViewportSize({width:720,height:1100});await page.locator('.manual-add-launcher').click();
  await page.locator('#manual-task').fill('纸质阅读与笔记');await page.locator('#manual-start').fill('2026-11-26T08:00');await page.locator('#manual-end').fill('2026-11-26T09:00');
  await shot('-补记关闭','.analysis-panel',['.manual-entry-close','#manual-task','#manual-start','#manual-end','.manual-entry-preview','.manual-entry-note','.manual-entry-save']);
  await page.locator('.manual-entry-close').click();await page.locator('#heading-records').scrollIntoViewIfNeeded();
  await page.locator('.record-delete-button').first().click();
  await shot('-删除关闭','.analysis-panel',['.record-delete-close','.record-delete-cancel','.record-delete-confirm']);await page.locator('.record-delete-close').click();
  // Confirm modal controls also fit the expanded analysis window.
  await page.locator('.analysis-zoom').click();await page.setViewportSize({width:920,height:1100});await page.locator('.analysis-add').click();
  const expanded=await page.locator('.manual-entry-dialog').evaluate(dialog=>{
   const box=dialog.getBoundingClientRect();return [...dialog.querySelectorAll('button,input,select')].filter(e=>e.getClientRects().length).every(e=>{const r=e.getBoundingClientRect();return r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom;});
  });assert(expanded);result.push({check:'expanded manual controls fit',passed:expanded});
  await page.setViewportSize({width:506,height:1100});await seed(true);
  await shot('-休息关闭','#attention-timer',['.rest-close','.rest-start','.rest-snooze']);
  assert.deepEqual(errors,[]);console.log(JSON.stringify(result,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
