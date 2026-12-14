const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const completeTestCheckIn = require('./complete_test_checkin.cjs');

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:720,height:1050},deviceScaleFactor:1.5,colorScheme:'dark',timezoneId:'Asia/Shanghai'});
    const now = new Date('2026-12-06T20:00:00+08:00');
    await page.clock.install({time:now}); await page.clock.pauseAt(now);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../src/Web/index.html')).href);
    await completeTestCheckIn(page);
    await page.locator('.activity-launcher').click();
    const section = page.locator('.analysis-distribution-section');
    const bars = section.locator('.analysis-task-row');
    assert(await section.locator('.task-empty').isVisible());
    assert(await section.locator('.task-plot').isHidden());
    await page.evaluate(async () => {
      const state = structuredClone(window.openai.widgetState.privateContent); delete state.writer;
      const journal = new AttentionTaskJournal.Journal(undefined, Date.now());
      const sessions = [
        ['练习写作','12-01T09:00',85], ['练习写作','12-02T09:00',90],
        ['读书','12-03T10:00',90], ['整理笔记','12-03T13:00',55],
        ['复习','12-04T14:00',45], ['构思提纲','12-04T16:00',40],
        ['做习题','12-05T10:00',32], ['回复邮件','12-06T09:00',15],
        ['备份资料','12-06T11:00',5], ['月初前的长任务名称用于检查窄窗','11-25T08:00',200]
      ];
      for (const [task, date, minutes] of sessions) {
        const start = new Date('2026-'+date+':00+08:00'), cycle = new Date(start);
        cycle.setTime(new AttentionTimerCore.Timer(undefined, +start).view().cycleStartMs);
        journal.credit({task,phase:'focus',cycleStartMs:+cycle,startMs:+start,endMs:+start+minutes*60000,seconds:minutes*60});
        journal.stop();
      }
      state.journal=journal.serialize();
      window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:state}}}}));
      window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
    });
    assert.equal(await page.locator('#analysis-range').inputValue(),'week');
    assert.deepEqual(await bars.locator('.analysis-task-name').allTextContents(), ['练习写作','读书','整理笔记','复习','构思提纲','做习题']);
    assert.equal(await bars.first().getAttribute('data-seconds'),String(175*60));
    assert.equal(await section.locator('button').count(),0);
    for (const [range,width] of [['month',380],['today',380],['week',720]]) {
      await page.setViewportSize({width,height:1050});
      await page.locator('#analysis-range').selectOption(range);
      assert.equal(await bars.count(),range==='today'?2:6);
      if (range==='month') assert.match(await bars.first().getAttribute('title'),/月初前/);
      if (range==='today') assert.equal(await bars.first().getAttribute('data-task'),'回复邮件');
      const geometry=await section.evaluate(el=>{
        const ceiling=parseFloat(el.querySelector('.duration-axis').firstChild.textContent)*3600;
        return {fits:el.scrollWidth<=el.clientWidth+1,bars:[...el.querySelectorAll('.analysis-task-row')].map(row=>{
          const column=row.querySelector('.task-chart-column').getBoundingClientRect(), bar=row.querySelector('.task-bar').getBoundingClientRect();
          return {left:bar.left,bottom:bar.bottom,ratio:bar.height/column.height,expected:Number(row.dataset.seconds)/ceiling};
        })};
      });
      assert(geometry.fits, JSON.stringify(await section.evaluate(el=>[el.clientWidth,el.scrollWidth,...[...el.querySelectorAll("*")].filter(e=>e.getBoundingClientRect().right>el.getBoundingClientRect().right+0.5).map(e=>[e.className,e.getBoundingClientRect().width,e.scrollWidth])])));
      geometry.bars.forEach((bar,i)=>{
        assert(Math.abs(bar.ratio-bar.expected)<0.002);
        if(i) assert(bar.left>geometry.bars[i-1].left && Math.abs(bar.bottom-geometry.bars[i-1].bottom)<1);
      });
    }
    assert(await page.locator('.local-state-controls').isHidden());
    assert(await page.locator('#analysis-actions').isHidden());
    if(process.env.TASK_CHART_PREVIEW) {
      await page.locator('.analysis-scroll').evaluate(el=>{
        const target=el.querySelector('.analysis-distribution-section');
        el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top;
      });
      await page.locator('.analysis-panel').screenshot({path:process.env.TASK_CHART_PREVIEW});
    }
    console.log('Verified top six, combined sessions, fewer than six, empty chart, 7/30-day filter, hour scale, chart geometry and narrow window.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
