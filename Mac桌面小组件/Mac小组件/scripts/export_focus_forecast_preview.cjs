// Reproducible 1.23 previews from explicit synthetic samples only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),OUT=path.join(ROOT,'素材库/时钟类型'),BASE=new Date('2026-11-30T20:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 try {
  const page=await browser.newPage({viewport:{width:506,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'}),errors=[],results=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const seed=async enough=>{await page.evaluate(async enough=>{
   const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='阅读与整理';timer.focusUsedSeconds=5400;
   const journal=new AttentionTaskJournal.Journal(undefined,now);journal.credit({task:'阅读与整理',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-5400000,endMs:now,seconds:5400});journal.stop();
   const entries=[],colors=['green','orange','yellow','red'],samples=[[155,140,150],[110,95,105],[75,80,90],[30,40,35]];
   if(enough)for(let index=0;index<colors.length;index++)for(let n=0;n<3;n++){const start=timer.cycleStartMs-(index*3+n+1)*86400000;entries.push({id:`demo-${index}-${n}`,state:colors[index],outcome:'enough',cycleStartMs:start,cycleEndMs:start+86400000,focusSeconds:samples[index][n]*60,atMs:start+16*3600000});}
   const demo={privateContent:{timer,journal:journal.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:new AttentionWorkRest.Tracker(undefined,now).serialize(),appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},focusForecast:{version:1,entries}}};window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
  },enough);await page.reload();};
  const shot=async(suffix,selector,required=[])=>{await page.evaluate(()=>document.activeElement?.blur());const geometry=await page.locator(selector).evaluate((element,required)=>{const b=element.getBoundingClientRect();return {width:b.width,height:b.height,controls:required.map(selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect();return{selector,visible:el.getClientRects().length>0,inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom};})};},required);for(const c of geometry.controls)assert(c.visible&&c.inside,`${suffix}: ${c.selector} should be within preview`);const file=path.join(OUT,`留白-1.23${suffix}.png`);await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});results.push({file,...geometry});};
  const open=async()=>{await page.setViewportSize({width:920,height:1100});await page.locator('.activity-launcher').click();await page.locator('#analysis-actions').scrollIntoViewIfNeeded();await page.locator('.analysis-zoom').click();assert(await page.locator('.insights-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));};
  await seed(true);await shot('','#attention-timer',['.timer-dial','.task-panel','.timer-switch']);
  await open();await shot('-时序实验','.analysis-panel',['.forecast-table','.forecast-apply']);
  await page.locator('.forecast-record-card').scrollIntoViewIfNeeded();await shot('-日样本','.analysis-panel',['.forecast-state','.forecast-outcome','.forecast-record']);
  await page.locator('.forecast-history summary').scrollIntoViewIfNeeded();await page.locator('.insights-scroll').evaluate(el=>{const target=el.querySelector('.forecast-history');el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top;});await shot('-日常时序','.analysis-panel',['.forecast-history summary']);
  await seed(false);await open();await shot('-样本不足','.analysis-panel',['.forecast-table','.forecast-apply']);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,previews:results,pageErrors:errors},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
