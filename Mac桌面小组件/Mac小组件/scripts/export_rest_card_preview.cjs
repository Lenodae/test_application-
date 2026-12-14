// 1.27 rest-card previews use reproducible synthetic data in a fresh browser profile.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),OUT=path.join(ROOT,'素材库/时钟类型');
const VERSION='1.27',BASE=new Date('2026-11-30T12:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 try {
  const page=await browser.newPage({viewport:{width:506,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'}),errors=[],results=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const seed=async({restSeconds=120,theme='light',skin='classic'}={})=>{
   await page.evaluate(async({restSeconds,theme,skin})=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='读几页书';timer.focusUsedSeconds=3600;
    const journal=new AttentionTaskJournal.Journal(undefined,now);journal.remember('读几页书',now);
    journal.credit({task:'读几页书',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-7200000,endMs:now-3600000,seconds:3600});journal.stop();
    const rest=new AttentionWorkRest.Tracker(undefined,now);rest.tick(now,3000);rest.startRest(now-restSeconds*1000);rest.view(now);
    const demo={privateContent:{timer,journal:journal.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:rest.serialize(),appearance:{...AttentionTimerAppearance.defaults(),theme,skin},stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',atMs:now}]},focusForecast:{version:1,entries:[]}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },{restSeconds,theme,skin});await page.reload();await page.mouse.move(0,0);
  };
  const shot=async(suffix,controls)=>{
   await page.evaluate(()=>document.activeElement?.blur());await page.mouse.move(0,0);
   const geometry=await page.locator('#attention-timer').evaluate((element,selectors)=>{
    const b=element.getBoundingClientRect();return{width:b.width,height:b.height,controls:selectors.map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return{selector:s,visible:el.getClientRects().length>0,inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom};})};
   },controls);
   for(const control of geometry.controls)assert(control.visible&&control.inside,`${suffix}: ${control.selector} clipped`);
   const file=path.join(OUT,`留白-${VERSION}${suffix}.png`);await page.locator('#attention-timer').screenshot({path:file,omitBackground:true,animations:'disabled'});results.push({file,...geometry});
  };
  const main=['.timer-switch','.task-panel'];
  await seed();await shot('',[...main,'.rest-close','.rest-countdown','.rest-details summary']);
  await page.locator('.rest-details summary').click();await shot('-休息详情',[...main,'.rest-close','.rest-resume']);
  await seed({restSeconds:299});await page.clock.runFor(1500);assert(await page.locator('.rest-banner').isVisible());
  await shot('-休息完成',[...main,'.rest-close','.rest-title']);
  await page.clock.runFor(9000);assert(await page.locator('.rest-banner').isHidden());await shot('-自动收起',main);
  await seed({skin:'blue-whale'});await shot('-蓝鲸',[...main,'.rest-close','.rest-countdown']);
  await seed({theme:'dark',skin:'blue-whale'});await shot('-蓝鲸深色',[...main,'.rest-close','.rest-countdown']);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,previews:results,pageErrors:errors},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
