// Version1.26 daily-check-in design previews. Only synthetic local browser data is used.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),OUT=path.join(ROOT,'素材库/时钟类型');
const VERSION='1.26',BASE=new Date('2026-11-30T09:00:00+08:00');
(async()=>{
 const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 try {
  const page=await browser.newPage({viewport:{width:506,height:1000},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'}),errors=[],results=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
  await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
  const seed=async(theme='light',skin='classic')=>{
   await page.evaluate(async({theme,skin})=>{
    const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='读几页书';
    const demo={privateContent:{timer,journal:new AttentionTaskJournal.Journal(undefined,now).serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:new AttentionWorkRest.Tracker(undefined,now).serialize(),appearance:{...AttentionTimerAppearance.defaults(),theme,skin},stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'},dailyCheckIn:{version:1,entries:[]},focusForecast:{version:1,entries:[]}}};
    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
   },{theme,skin});
   await page.reload();
   assert(await page.locator('.daily-checkin-overlay').isVisible());
   assert.equal(await page.locator('[name=daily-feeling]:checked').count(),0);
   assert.equal(await page.locator('.daily-checkin-details').evaluate(el=>el.open),false);
  };
  const fill=async(sleep,feeling)=>{await page.locator('#daily-sleep').fill(String(sleep));await page.locator(`[name=daily-feeling][value=${feeling}]`).check();};
  const shot=async suffix=>{
   await page.evaluate(()=>document.activeElement?.blur());
   const geometry=await page.locator('#attention-timer').evaluate(element=>{
    const b=element.getBoundingClientRect(),required=['#daily-sleep','#daily-feeling','#daily-reminder','.daily-checkin-details summary','.daily-checkin-save','.daily-checkin-skip'];
    return{width:b.width,height:b.height,controls:required.map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return{selector:s,visible:el.getClientRects().length>0,inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom};})};
   });
   for(const control of geometry.controls)assert(control.visible&&control.inside,`${suffix}: ${control.selector} clipped`);
   const file=path.join(OUT,`留白-${VERSION}${suffix}.png`);
   await page.locator('#attention-timer').screenshot({path:file,omitBackground:true,animations:'disabled'});results.push({file,...geometry});
  };
  await seed();await shot('');
  await fill(6.5,'good');await shot('-已选择');
  await seed('dark');await fill(8,'tired');await shot('-深色');
  await seed('light','blue-whale');await fill(7.5,'good');await shot('-蓝鲸');
  await seed('dark','blue-whale');await fill(5.5,'exhausted');await shot('-蓝鲸深色');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,previews:results,pageErrors:errors},null,2));
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
