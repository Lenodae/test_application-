const completeTestCheckIn = require('./complete_test_checkin.cjs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const version = require('node:fs').readFileSync(path.resolve(__dirname,'../VERSION'),'utf8').trim();
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:506,height:900},deviceScaleFactor:1.5,colorScheme:'dark',timezoneId:'Asia/Shanghai'});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    const now = new Date('2026-12-06T09:00:00+08:00');
    await page.clock.install({time:now}); await page.clock.pauseAt(now);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../src/Web/index.html')).href);
    const field = key => page.locator('[data-record-option="'+key+'"]');
    const click = css => page.locator(css).click();
    const saved = () => page.evaluate(()=>window.attentionNative.whenStateSaved());
    const options = () => page.evaluate(()=>window.openai.widgetState.privateContent.recordOptions);
    const settings = async () => {
      await page.setViewportSize({width:720,height:1000});
      await click('.settings-button'); await click('[data-page=records]');
    };
    const nextDay = async day => {
      await page.clock.setSystemTime(new Date('2026-12-'+day+'T09:00:00+08:00'));
      await page.reload(); await page.locator('.daily-checkin-overlay').waitFor({state:'visible'});
      await page.setViewportSize({width:506,height:900});
    };
    const shot = async (suffix,selector) => {
      if (!process.env.GREETING_PREVIEW_DIR) return;
      await page.locator(selector).screenshot({path:path.join(process.env.GREETING_PREVIEW_DIR,'留白-'+version+suffix+'.png'),omitBackground:true});
    };
    assert.equal(await page.locator('#daily-checkin-title').textContent(),'今天，感觉怎么样？');
    assert(await page.locator('#daily-beverage').isHidden());
    assert.equal(await page.locator('#daily-reminder,.daily-checkin-details,.daily-checkin-plan').count(),0);
    await shot('','#attention-timer');
    await click('.daily-add-items summary'); await click('.daily-add-beverage');
    assert(await page.locator('#daily-beverage').isVisible());
    await page.locator('[name=daily-beverage][value=coffee]').check();
    await page.locator('#daily-sleep').fill('7');
    await page.locator('[name=daily-feeling][value=good]').check();
    await click('.daily-checkin-save'); await saved();
    await settings();
    await field('greetingTitle').fill('试写'); await click('.cancel-button');
    assert.equal((await options()).greetingTitle,'今天，感觉怎么样？');
    await settings();
    await field('greetingTitle').fill('早上好，昨晚睡得好吗？');
    await field('greetingIntro').fill('慢慢醒来，今天按自己的节奏。');
    await field('includeBeverage').check();
    await field('includeBeverage').scrollIntoViewIfNeeded();
    await shot('-问候设置','.settings-panel');
    await click('.save-button'); await saved(); await page.reload();
    assert.equal((await options()).greetingTitle,'早上好，昨晚睡得好吗？');
    assert((await options()).includeBeverage);
    await nextDay('07');
    assert.equal(await page.locator('#daily-checkin-title').textContent(),'早上好，昨晚睡得好吗？');
    assert.equal(await page.locator('.daily-checkin-intro').textContent(),'慢慢醒来，今天按自己的节奏。');
    assert(await page.locator('#daily-beverage').isVisible());
    assert.equal(await page.locator('[name=daily-beverage]:checked').count(),0);
    await shot('-自定义问候','#attention-timer');
    await completeTestCheckIn(page); await saved();
    await settings(); await field('greetingIntro').fill('');
    await click('[data-reset-setting="record:greetingTitle"]');
    await field('includeBeverage').uncheck();
    await click('.save-button'); await saved(); await nextDay('08');
    assert.equal(await page.locator('#daily-checkin-title').textContent(),'今天，感觉怎么样？');
    assert(await page.locator('.daily-checkin-intro').isHidden());
    assert(await page.locator('#daily-beverage').isHidden());
    const first = await page.evaluate(()=>window.openai.widgetState.privateContent.dailyCheckIn.entries.find(e=>e.day==='2026-12-06'));
    assert.equal(first.beverage,'coffee');
    assert.deepEqual(errors,[]);
    console.log('Verified default and per-form beverage visibility, cancel/save/reset of custom greetings, blank subtitle, persistent beverage preference, reload, rollover and saved history.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
