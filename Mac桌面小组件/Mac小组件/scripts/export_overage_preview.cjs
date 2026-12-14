// Reproducible 1.15 screenshots with isolated example data only.
// Run after prepare_web.py. PLAYWRIGHT_MODULE / PLAYWRIGHT_CHANNEL are optional.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),OUT=path.join(ROOT,'素材库/时钟类型');
const BASE=new Date('2026-11-26T22:00:00+08:00');

(async()=>{
  const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],
    ...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
  const results=[],errors=[];
  try {
    const page=await browser.newPage({viewport:{width:506,height:1100},deviceScaleFactor:2,colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await page.evaluate(async()=>{
      const now=Date.now(),t=new AttentionTimerCore.Timer(undefined,now),timer=t.serialize();
      timer.task='整理阅读笔记';timer.focusUsedSeconds=182*60;
      const journal=new AttentionTaskJournal.Journal(undefined,now);
      journal.credit({task:'阅读与整理',phase:'focus',cycleStartMs:timer.cycleStartMs,
        startMs:Date.parse('2026-11-26T17:00:00+08:00'),endMs:Date.parse('2026-11-26T20:02:00+08:00'),seconds:182*60});
      journal.stop();journal.remember('阅读与整理',now);journal.remember('整理阅读笔记',now);
      const workRest=new AttentionWorkRest.Tracker(undefined,now);workRest.tick(now,600);
      const ratings=new AttentionInsights.Ratings(undefined,now);
      const demo={privateContent:{timer,journal:journal.serialize(),workRest:workRest.serialize(),ratings:ratings.serialize(now),
        appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},
        selectedState:'green',ringDragConfirmed:false,recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
      window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
      window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
    });
    await page.reload();
    const shot=async(suffix,selector,required=[])=>{
      await page.evaluate(()=>document.activeElement?.blur());
      const geometry=await page.locator(selector).evaluate((element,required)=>{
        const box=element.getBoundingClientRect();
        const controls=required.flatMap(selector=>[...document.querySelectorAll(selector)].map(target=>{
          const r=target.getBoundingClientRect();
          let visible=target.getClientRects().length>0;
          for(let parent=target.parentElement;parent&&parent!==element;parent=parent.parentElement){
            const style=getComputedStyle(parent);
            if(['hidden','auto','scroll'].includes(style.overflowY)){
              const clip=parent.getBoundingClientRect();visible=visible&&r.top>=clip.top&&r.bottom<=clip.bottom;
            }
          }
          return {selector,visible,inside:r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom};
        }));
        return {width:box.width,height:box.height,controls};
      },required);
      assert(geometry.controls.length>=required.length,'all required screenshot controls exist');
      for(const control of geometry.controls) assert(control.visible&&control.inside,`${suffix}: ${control.selector} is clipped`);
      const file=path.join(OUT,`留白-1.15${suffix}.png`);
      await page.locator(selector).screenshot({path:file,omitBackground:true,animations:'disabled'});
      results.push({file,...geometry});
    };
    await shot('','#attention-timer',['.timer-dial','.task-panel','.timer-switch']);
    await page.setViewportSize({width:920,height:1100});
    await page.locator('.activity-launcher').click();await page.locator('.analysis-zoom').click();
    await page.locator('.analysis-add').click();
    await page.locator('#manual-task').fill('纸质阅读与笔记');
    await page.locator('#manual-start').fill('2026-11-26T08:00');
    await page.locator('#manual-end').fill('2026-11-26T12:30');
    await page.locator('#manual-phase').selectOption('focus');
    const preview=await page.locator('.manual-entry-preview').textContent();
    assert.match(preview,/本次 4 小时 30 分钟/);
    assert.match(preview,/计入专注额度 28 分钟/);
    assert.match(preview,/超额 4 小时 2 分钟，仍可完整保存/);
    await shot('-超额补记','.analysis-panel',['.manual-entry-dialog','#manual-task','#manual-start','#manual-end','.manual-entry-preview','.manual-entry-note','.manual-entry-cancel','.manual-entry-save']);
    await page.locator('.manual-entry-save').click();
    await page.locator('.manual-entry-overlay').waitFor({state:'hidden'});await page.evaluate(()=>window.attentionNative.whenStateSaved());
    assert.equal(await page.locator('.dial-time').textContent(),'0:00');
    assert.equal(Number(await page.locator('.usage-overage').getAttribute('data-seconds')),242*60);
    const totals=await page.locator('.timeline-bucket').evaluateAll(bars=>bars.reduce((sum,bar)=>sum+Number(bar.dataset.macSeconds)+Number(bar.dataset.manualSeconds),0));
    assert.equal(totals,452*60);
    await shot('-超额记录','.analysis-panel',['.usage-overage','.timeline-chart','.timeline-detail','.analysis-footnote']);
    await page.locator('#heading-records').scrollIntoViewIfNeeded();
    const durations=await page.locator('.analysis-record-duration').allTextContents();
    assert(durations.some(text=>text.includes('4 小时 30 分钟')));
    assert.equal(await page.locator('.analysis-record').count(),2);
    await shot('-记录明细','.analysis-panel',['.analysis-table-heading','.analysis-record','.analysis-record-duration','.analysis-footnote']);
    // Also validate the ordinary 720px window: the zoomed export must not hide
    // a clipping problem in the user's normal-size manual-entry form.
    await page.locator('.analysis-zoom').click();await page.setViewportSize({width:720,height:1100});
    await page.locator('.analysis-add').click();
    await page.locator('#manual-task').fill('另一段纸质阅读');
    await page.locator('#manual-start').fill('2026-11-26T13:00');
    await page.locator('#manual-end').fill('2026-11-26T16:30');
    await page.locator('#manual-phase').selectOption('focus');
    const ordinaryForm=await page.locator('.manual-entry-overlay').evaluate(overlay=>{
      const box=overlay.getBoundingClientRect(),dialog=overlay.querySelector('.manual-entry-dialog'),r=dialog.getBoundingClientRect();
      const controls=[...overlay.querySelectorAll('.manual-entry-preview,.manual-entry-note,.manual-entry-actions button')].map(element=>{
        const c=element.getBoundingClientRect();return {inside:c.top>=box.top&&c.bottom<=box.bottom&&c.left>=box.left&&c.right<=box.right};
      });
      return {width:r.width,height:r.height,inside:r.top>=box.top&&r.bottom<=box.bottom,controls};
    });
    assert(ordinaryForm.inside&&ordinaryForm.controls.every(control=>control.inside),'ordinary-size manual entry must retain its full note and both actions');
    results.push({check:'ordinary 720px manual form',...ordinaryForm});
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(results,null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
