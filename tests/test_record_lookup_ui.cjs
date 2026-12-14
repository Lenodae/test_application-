const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py. Use synthetic records in an isolated browser context.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:720,height:1100},timezoneId:'Asia/Shanghai',colorScheme:'dark',deviceScaleFactor:1.5});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const now = new Date('2026-12-06T18:00:00+08:00');
    await page.clock.install({time:now});
    await page.clock.pauseAt(now);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../src/Web/index.html')).href);
    await completeTestCheckIn(page);
    await page.evaluate(async () => {
      const now = Date.now(), state = structuredClone(window.openai.widgetState.privateContent);
      delete state.writer;
      const journal = new AttentionTaskJournal.Journal(undefined, now);
      const sessions = [
        ['阅读笔记','11-24T09:00',30], ['阅读笔记','12-02T10:00',20],
        ['整理笔记','12-02T23:50',20], ['看书','12-03T13:40',23],
        ['阅读笔记','12-03T16:00',10], ['复习 Swift','12-03T16:13',15],
        ['看书','12-04T10:00',40]
      ];
      for (const [task, local, minutes] of sessions) {
        const start = new Date('2026-'+local+':00+08:00'), cycle = new Date(start);
        cycle.setTime(new AttentionTimerCore.Timer(undefined, +start).view().cycleStartMs);
        journal.credit({task,phase:'focus',cycleStartMs:+cycle,startMs:+start,endMs:+start+minutes*60000,seconds:minutes*60});
        journal.stop();
      }
      state.journal=journal.serialize();
      window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:state}}}}));
      window.attentionNative.command('snapshot');
      await window.attentionNative.whenStateSaved();
    });
    await page.locator('.activity-launcher').click();
    const lookup=page.locator('.record-day'), popup=page.locator('.record-browser-overlay');
    const rows=popup.locator('.analysis-record'), name=popup.locator('.record-browser-name');
    const select=popup.locator('.record-browser-day');
    const journalBefore=await page.evaluate(()=>JSON.stringify(window.openai.widgetState.privateContent.journal));
    assert(await popup.isHidden());
    assert.equal(await page.locator('#analysis-records-view .analysis-record').count(),0);
    await lookup.selectOption('2026-12-03');
    assert(await popup.isVisible());
    assert.equal(await rows.count(),4);
    assert.match(await rows.filter({hasText:'整理笔记'}).textContent(),/10 分钟/);
    await page.locator('#analysis-sort').selectOption('duration');
    assert.match(await rows.first().textContent(),/看书/);
    await name.fill('笔记');
    assert.equal(await rows.count(),2);
    await name.fill(' SWIFT ');
    assert.equal(await rows.count(),1);
    await name.fill('未找到');
    assert(await popup.locator('.analysis-empty').isVisible());
    assert.equal(await rows.count(),0);
    await name.fill('');
    await select.selectOption('2026-12-05');
    assert.match(await popup.locator('.analysis-empty').textContent(),/这一天没有记录/);
    await page.keyboard.press('Escape');
    assert(await popup.isHidden());
    assert(await lookup.evaluate(e=>document.activeElement===e));
    await page.locator('.record-name').fill('阅读');
    await page.locator('.record-name').press('Enter');
    assert.equal(await select.inputValue(),'');
    assert.equal(await rows.count(),2);
    await popup.locator('.record-browser-close').click();
    await page.locator('#analysis-range').selectOption('month');
    await page.locator('.record-search-button').click();
    assert.equal(await rows.count(),3);
    await page.setViewportSize({width:380,height:820});
    assert(await popup.locator('.record-browser').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await rows.first().locator('.record-delete-button').click();
    assert(await page.locator('.record-delete-overlay').isVisible());
    await page.keyboard.press('Escape');
    assert(await popup.isVisible());
    assert.equal(await rows.count(),3);
    assert.equal(await page.evaluate(()=>JSON.stringify(window.openai.widgetState.privateContent.journal)), journalBefore);
    await popup.locator('.record-browser-close').click();
    await page.setViewportSize({width:720,height:1100});
    await page.locator('#analysis-range').selectOption('week');
    await lookup.selectOption('2026-12-03');
    assert.equal(await rows.count(),4);
    assert.equal(await name.inputValue(),'');
    if (process.env.RECORD_PREVIEW_DIR) {
      await page.locator('#analysis-sort').selectOption('recent');
      await page.evaluate(()=>document.activeElement.blur());
      const dest=process.env.RECORD_PREVIEW_DIR;
      await page.locator('.analysis-panel').screenshot({path:path.join(dest,'留白-1.45-当天记录.png')});
      await popup.locator('.record-browser-close').click();
      await page.locator('.record-name').fill('');
      await page.locator('.analysis-scroll').evaluate(el=>{
        const heading=el.querySelector('#heading-records');
        el.scrollTop+=heading.getBoundingClientRect().top-el.getBoundingClientRect().top-8;
      });
      await page.evaluate(()=>document.activeElement.blur());
      await page.locator('.analysis-panel').screenshot({path:path.join(dest,'留白-1.45.png')});
    }
    assert.deepEqual(errors,[]);
    console.log('Verified collapsed lookup, date popup, partial names, range and day filters, midnight, sorting, keyboard focus, narrow geometry, deletion cancellation and unchanged journal.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
