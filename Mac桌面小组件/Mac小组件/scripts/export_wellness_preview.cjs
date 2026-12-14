// Reproducible 1.14 previews using isolated example data, never the user's state.
// Run after prepare_web.py; PLAYWRIGHT_MODULE and PLAYWRIGHT_CHANNEL are optional.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, '素材库/时钟类型');
const BASE = new Date('2026-11-26T15:20:00+08:00');

(async () => {
  const browser = await chromium.launch({headless:true, ignoreDefaultArgs:['--hide-scrollbars'],
    ...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
  const result = [], errors = [];
  try {
    const page = await browser.newPage({viewport:{width:506,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE}); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    const seed = async ({sample='enough',continuous=1560,used=2400,rest=false}={}) => {
      await page.evaluate(async ({sample,continuous,used,rest}) => {
        const now=Date.now(), t=new AttentionTimerCore.Timer(undefined,now), timer=t.serialize();
        timer.task='整理创意'; timer.focusUsedSeconds=used;
        const journal=new AttentionTaskJournal.Journal(undefined,now);
        journal.credit({task:'阅读与整理',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-used*1000,endMs:now,seconds:used}); journal.stop();
        for(const task of ['阅读与整理','设计留白','纸质阅读','整理创意']) journal.remember(task,now);
        const day=86400000;
        const examples=sample==='enough' ? [
          {offset:-5*day,state:'smooth'},{offset:-4*day,state:'smooth'},{offset:-3*day,state:'normal'},
          {offset:-2*day,state:'smooth'},{offset:-2*day+60000,state:'smooth'},
          {offset:-day,state:'smooth'},{offset:-day+60000,state:'normal'},{offset:0,state:'smooth'}
        ] : [{offset:-day,state:'normal'},{offset:-day+60000,state:'smooth'}];
        const ratings=new AttentionInsights.Ratings({version:1,ratings:examples.map((entry,index)=>({
          id:`preview-${index}`,state:entry.state,atMs:now+entry.offset,continuousSeconds:1560
        }))},now);
        const workRest=new AttentionWorkRest.Tracker(undefined,now); workRest.tick(now,continuous);
        if(rest) workRest.startRest(now-120000);
        const demo={privateContent:{timer,journal:journal.serialize(),ratings:ratings.serialize(now),workRest:workRest.serialize(),
          appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},
          selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
      },{sample,continuous,used,rest});
      await page.reload();
      await page.evaluate(()=>document.activeElement?.blur());
    };
    const shot = async (suffix,selector,required=[]) => {
      await page.evaluate(()=>document.activeElement?.blur());
      const geometry=await page.locator(selector).evaluate((element,required)=>{
        const box=element.getBoundingClientRect();
        const controls=required.map(selector=>{
          const target=document.querySelector(selector),r=target.getBoundingClientRect();
          return {selector,visible:target.getClientRects().length>0,
            inside:r.left>=box.left && r.right<=box.right && r.top>=box.top && r.bottom<=box.bottom};
        });
        return {width:box.width,height:box.height,controls};
      },required);
      assert(geometry.width>0 && geometry.height>0);
      for(const control of geometry.controls) assert(control.visible&&control.inside,`${suffix}: ${control.selector} must be fully inside the screenshot`);
      const file=path.join(OUT,`留白-1.14${suffix}.png`);
      await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});
      result.push({file,...geometry});
    };
    await seed();
    await shot('','#attention-timer',['.timer-dial','.task-panel','.timer-switch']);
    await page.emulateMedia({colorScheme:'dark'});
    await shot('-黑夜','#attention-timer',['.timer-dial','.task-panel','.timer-switch']);
    await page.emulateMedia({colorScheme:'light'});

    const openInsights = async () => {
      await page.setViewportSize({width:920,height:1100});
      await page.locator('.activity-launcher').click();
      await page.locator('#analysis-actions').scrollIntoViewIfNeeded();
      await page.locator('.analysis-zoom').click();
      const content=await page.locator('.insights-scroll').evaluate(element=>({height:element.clientHeight,scroll:element.scrollHeight,width:element.clientWidth,scrollWidth:element.scrollWidth}));
      assert(content.scrollWidth<=content.width+1,'insight content has no horizontal overflow');
      assert(content.scroll<=content.height+1,'zoomed preview shows every card without scrolling');
    };
    await openInsights();
    assert.match(await page.locator('.insight-prediction').textContent(),/可能感觉顺畅/);
    await shot('-本地状态','.analysis-panel',['.insight-prediction','.rating-actions','.insight-rest-start','.rating-history summary']);
    await seed({sample:'insufficient'}); await openInsights();
    assert.match(await page.locator('.insight-evidence').textContent(),/暂不能估计/);
    await shot('-样本不足','.analysis-panel',['.insight-prediction','.rating-actions','.insight-rest-start','.rating-history summary']);

    await seed({continuous:3000,used:3000}); await page.setViewportSize({width:506,height:1100});
    assert(await page.locator('.rest-banner').isVisible());
    await shot('-休息提醒','#attention-timer',['.timer-dial','.rest-banner','.rest-start','.rest-snooze']);
    await seed({continuous:3000,used:3000,rest:true});
    await shot('-休息中','#attention-timer',['.timer-dial','.rest-banner','.rest-resume']);

    await seed(); await page.setViewportSize({width:920,height:1100});
    // Match the native host's presentation only; no native preferences are
    // read or saved, and the isolated bridge retains its local preview backend.
    await page.evaluate(()=>{window.attentionNative.isNative=true;});
    await page.locator('.settings-button').click();
    await page.locator('[data-page=general]').click();
    await page.locator('.settings-zoom').click();
    await shot('-设置','.settings-panel',['#widget-shortcut','#timer-shortcut','.save-button']);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(result,null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
