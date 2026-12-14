// Reproducible 1.24 screenshots; no personal app files or data are read.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),OUT=path.join(ROOT,'素材库/时钟类型'),BASE=new Date('2026-11-30T09:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 try{
  const page=await browser.newPage({viewport:{width:506,height:950},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'}),errors=[],results=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const seed=async(theme='light')=>{await page.evaluate(async theme=>{const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='读几页书';const demo={privateContent:{timer,journal:new AttentionTaskJournal.Journal(undefined,now).serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:new AttentionWorkRest.Tracker(undefined,now).serialize(),appearance:{...AttentionTimerAppearance.defaults(),theme},stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},dailyCheckIn:{version:1,entries:[]},focusForecast:{version:1,entries:[]}}};window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();},theme);await page.reload();};
  const shot=async(suffix,selector,required=[])=>{await page.evaluate(()=>document.activeElement?.blur());const geometry=await page.locator(selector).evaluate((element,required)=>{const b=element.getBoundingClientRect();return{width:b.width,height:b.height,controls:required.map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return{selector:s,visible:el.getClientRects().length>0,inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom};})};},required);for(const c of geometry.controls)assert(c.visible&&c.inside,`${suffix}: ${c.selector} must be visible inside screenshot`);const file=path.join(OUT,`留白-1.24${suffix}.png`);await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});results.push({file,...geometry});};
  await seed();await page.locator('#daily-sleep').fill('6.5');await page.locator('#daily-feeling').selectOption('tired');
  await shot('','#attention-timer',['#daily-sleep','#daily-feeling','#daily-reminder','.daily-checkin-save','.daily-checkin-skip']);
  await page.locator('.daily-checkin-save').click();await page.locator('.daily-checkin-overlay').waitFor({state:'hidden'});await page.evaluate(()=>window.attentionNative.whenStateSaved());
  await shot('-主界面','#attention-timer',['.timer-dial','.task-panel','.timer-switch']);
  await page.setViewportSize({width:720,height:1100});await page.locator('.activity-launcher').click();await page.locator('#analysis-actions').scrollIntoViewIfNeeded();await page.locator('.daily-checkin-summary').scrollIntoViewIfNeeded();
  await shot('-今日状态','.analysis-panel',['.daily-checkin-summary','.daily-checkin-edit']);
  await page.setViewportSize({width:506,height:950});await seed('dark');await page.locator('#daily-sleep').fill('5.5');await page.locator('#daily-feeling').selectOption('exhausted');
  await shot('-深色问候','#attention-timer',['#daily-sleep','#daily-feeling','#daily-reminder','.daily-checkin-save','.daily-checkin-skip']);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,previews:results,pageErrors:errors},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
