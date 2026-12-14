// Reproducible 1.18 zero-display previews with isolated example records.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-26T12:00:00+08:00');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  const result=[],errors=[];
  try{
    const page=await browser.newPage({viewport:{width:506,height:900},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    for(const [suffix,focus,recovery,title] of [
      ['',60*60,0,'今日剩余（含恢复）'],
      ['-专注已用完',210*60,0,'今日专注已用完']
    ]){
      await page.evaluate(async({focus,recovery})=>{
        const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();
        timer.task='整理阅读笔记';timer.focusUsedSeconds=focus;timer.recoveryUsedSeconds=recovery;
        const journal=new AttentionTaskJournal.Journal(undefined,now),start=now-(focus+recovery)*1000;
        journal.credit({task:'阅读与整理',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:start,endMs:start+focus*1000,seconds:focus});journal.stop();
        if(recovery){journal.credit({task:'休息',phase:'recovery',cycleStartMs:timer.cycleStartMs,startMs:start+focus*1000,endMs:now,seconds:recovery});journal.stop();}
        journal.remember('整理阅读笔记',now);
        const workRest=new AttentionWorkRest.Tracker(undefined,now);workRest.tick(now,600);
        const demo={privateContent:{timer,journal:journal.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:workRest.serialize(),
          appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,
          recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
      },{focus,recovery});
      await page.reload();await page.evaluate(()=>document.activeElement?.blur());
      assert.equal(await page.locator('.dial-phase-title').textContent(),title);
      if(focus===210*60){
        assert.equal(await page.locator('.dial-time').textContent(),'0:00');
        assert.equal(await page.locator('.dial-phase-detail').textContent(),'下次刷新再开始');
        assert(await page.locator('.timer-switch').isDisabled());assert(await page.locator('.dial-time').isDisabled());
        assert.doesNotMatch(await page.locator('.timer-dial').textContent(),/恢复剩余|开始恢复/);
        const preserved=await page.evaluate(()=>window.openai.widgetState.privateContent.timer);
        assert.equal(preserved.focusUsedSeconds,12600);assert.equal(preserved.recoveryUsedSeconds,0);
      }
      const geometry=await page.locator('#attention-timer').evaluate(root=>{
        const outer=root.getBoundingClientRect(),dial=root.querySelector('.timer-dial').getBoundingClientRect(),toggle=root.querySelector('.timer-switch').getBoundingClientRect(),label=root.querySelector('.dial-phase').getBoundingClientRect();
        const text=[...root.querySelectorAll('.dial-phase-title,.dial-phase-detail')].map(element=>{
          const range=document.createRange();range.selectNodeContents(element);const r=range.getBoundingClientRect();
          return {text:element.textContent,width:r.width,height:r.height,inside:r.left>=dial.left&&r.right<=dial.right&&r.top>=dial.top&&r.bottom<=dial.bottom};
        });
        return {width:outer.width,height:outer.height,labelBelowSwitch:label.top>=toggle.bottom,
          phase:text,lock:root.querySelector('.ring-adjust').getAttribute('aria-disabled')};
      });
      assert.equal(geometry.width,506);assert.equal(geometry.height,278);
      assert(geometry.labelBelowSwitch&&geometry.phase.every(text=>text.inside));
      const file=path.join(ROOT,`素材库/时钟类型/留白-1.18${suffix}.png`);
      await page.locator('#attention-timer').screenshot({path:file,omitBackground:true,animations:'disabled'});
      result.push({file,...geometry});
    }
    assert.deepEqual(errors,[]);console.log(JSON.stringify(result,null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
