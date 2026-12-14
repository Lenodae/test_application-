const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Run after prepare_web.py; all fixtures use isolated browser state.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),BASE=new Date('2026-11-26T12:00:00+08:00');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  const errors=[];let checks=0;
  try{
    const page=await browser.newPage({viewport:{width:720,height:1100},colorScheme:'light',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));
    await page.clock.install({time:BASE});await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT,'Mac小组件/Web/index.html')).href);
    await completeTestCheckIn(page); await page.evaluate(() => window.attentionNative.whenStateSaved());
    const click=s=>page.locator(s).click(),saved=()=>page.evaluate(()=>window.attentionNative.whenStateSaved());
    const state=()=>page.evaluate(()=>JSON.parse(JSON.stringify(window.openai.widgetState.privateContent)));
    const accounting=s=>({timer:s.timer,journal:s.journal,ratings:s.ratings,workRest:s.workRest,ringDragConfirmed:s.ringDragConfirmed});
    const snap=async()=>{await page.evaluate(()=>window.attentionNative.command('snapshot'));await saved();return accounting(await state());};
    const focus=selector=>page.locator(selector).evaluate(element=>document.activeElement===element);
    const passed=label=>{checks++;console.log('PASS',label);};
    const seed=async()=>{
      await page.evaluate(async()=>{
        const now=Date.now(),timer=new AttentionTimerCore.Timer(undefined,now).serialize();timer.task='保持当前任务';timer.focusUsedSeconds=1800;
        const journal=new AttentionTaskJournal.Journal(undefined,now);
        journal.credit({task:'已有记录',phase:'focus',cycleStartMs:timer.cycleStartMs,startMs:now-7200000,endMs:now-5400000,seconds:1800});journal.stop();
        for(const task of ['已有记录','纸质阅读','整理笔记'])journal.remember(task,now);
        const workRest=new AttentionWorkRest.Tracker(undefined,now);workRest.tick(now,600);
        const demo={privateContent:{dailyCheckIn:{version:1,entries:[{day:AttentionDailyCheckIn.dayKey(now),status:'skipped',sleepHours:null,feeling:null,reminderMinutes:50,mode:'auto',atMs:now}]},timer,journal:journal.serialize(),ratings:new AttentionInsights.Ratings(undefined,now).serialize(now),workRest:workRest.serialize(),
          appearance:AttentionTimerAppearance.defaults(),stateMinutes:{green:240,orange:180,yellow:120,red:60},selectedState:'green',ringDragConfirmed:false,
          recordOptions:{historyEnabled:true,showActivity:true,range:'today',sort:'recent'}}};
        window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:demo}}}));
        window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
      });await page.reload();
    };
    const ring=async()=>{await page.locator('.ring-adjust').focus();await page.keyboard.press('ArrowDown');assert(await page.locator('.ring-confirmation').isVisible());};
    const manual=async()=>{if(await page.locator('.analysis-panel').isHidden())await click('.manual-add-launcher');else await click('.analysis-add');await saved();};
    const deletion=async()=>{
      if(await page.locator('.analysis-panel').isHidden())await click('.activity-launcher');
      if(await page.locator('.record-browser-overlay').isHidden()) await click('.record-search-button');
      const button=page.locator('.record-delete-button').first(),id=await button.getAttribute('data-record-id');
      await button.click();return id;
    };
    const geometry=async(selector)=>{
      const info=await page.locator(selector).evaluate(dialog=>{
        const box=dialog.getBoundingClientRect(),button=dialog.querySelector('.dialog-close'),close=button.getBoundingClientRect(),range=document.createRange();
        range.selectNodeContents(dialog.querySelector('h2'));const heading=range.getBoundingClientRect();
        return {type:button.type,label:button.getAttribute('aria-label'),title:button.title,width:close.width,height:close.height,
          inside:close.left>=box.left&&close.right<=box.right&&close.top>=box.top&&close.bottom<=box.bottom,
          separate:heading.right+3<=close.left||heading.bottom+3<=close.top};
      });
      assert.equal(info.type,'button');assert(info.label&&info.title);assert.equal(info.width,28);assert.equal(info.height,28);assert(info.inside&&info.separate);
    };
    const waitForRejectedSave=async(errorSelector)=>{
      await page.evaluate(()=>{window.openai.setWidgetState=window.__normalDialogSave;window.__rejectDialogSave(new Error('isolated dialog save rejection'));});
      await page.locator(errorSelector).waitFor({state:'visible'});await saved();
    };
    const delaySave=()=>page.evaluate(()=>{window.__normalDialogSave=window.openai.setWidgetState.bind(window.openai);window.openai.setWidgetState=()=>new Promise((resolve,reject)=>{window.__rejectDialogSave=reject;});});

    await seed();const ringBefore=await snap();await ring();await geometry('.ring-confirmation');
    assert(await focus('.ring-cancel'));await page.keyboard.press('Tab');assert(await focus('.ring-allow'));
    await page.keyboard.press('Tab');assert(await focus('.ring-close'));
    await page.keyboard.press('Shift+Tab');assert(await focus('.ring-allow'));
    await click('.ring-close');assert(await page.locator('.ring-confirmation').isHidden());assert(await focus('.ring-adjust'));
    assert.deepEqual(await snap(),ringBefore);
    await ring();await page.locator('.ring-cancel').evaluate(button=>button.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,keyCode:229,bubbles:true,cancelable:true})));
    assert(await page.locator('.ring-confirmation').isVisible());await page.keyboard.press('Escape');
    assert(await page.locator('.ring-confirmation').isHidden());assert(await focus('.ring-adjust'));assert.deepEqual(await snap(),ringBefore);
    passed('ring close and Escape cancel without authorizing or changing budget; Tab cycles through all three buttons and IME is preserved');

    await seed();await manual();const manualBefore=await snap();await geometry('.manual-entry-dialog');
    await page.locator('#manual-task').fill('不应被保存的草稿');
    await page.locator('.manual-entry-dialog').evaluate(form=>{window.__manualSubmitCount=0;form.addEventListener('submit',()=>window.__manualSubmitCount++);});
    await page.locator('.manual-entry-close').focus();await page.keyboard.press('Shift+Tab');assert(await focus('.manual-entry-save'));
    await page.keyboard.press('Tab');assert(await focus('.manual-entry-close'));
    await click('.manual-entry-close');assert(await page.locator('.manual-entry-overlay').isHidden());assert(await focus('.analysis-add'));
    assert(await page.locator('.analysis-panel').isVisible());assert.equal(await page.evaluate(()=>window.__manualSubmitCount),0);
    assert.deepEqual(await snap(),manualBefore);
    passed('manual close is a non-submit cancel, discards only the draft and returns focus to the visible analysis entry');

    await manual();await page.locator('#manual-task').click();assert(await page.locator('.manual-task-history-list').isVisible());
    await page.keyboard.press('Escape');assert(await page.locator('.manual-task-history-list').isHidden());assert(await page.locator('.manual-entry-overlay').isVisible());
    await page.locator('#manual-task').evaluate(input=>{
      input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,keyCode:229,bubbles:true,cancelable:true}));
    });assert(await page.locator('.manual-entry-overlay').isVisible());
    await page.locator('#manual-task').evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'示例'})));
    await page.keyboard.press('Escape');assert(await page.locator('.manual-entry-overlay').isHidden());assert(await focus('.analysis-add'));
    assert(await page.locator('.analysis-panel').isVisible());assert.deepEqual(await snap(),manualBefore);
    passed('manual Escape first closes input history, ignores IME composition and then closes only the modal');

    await manual();await page.locator('#manual-task').fill('保存失败草稿');
    await page.locator('#manual-start').fill('2026-11-26T09:00');await page.locator('#manual-end').fill('2026-11-26T09:10');
    const beforeManualWait=await snap();await delaySave();await click('.manual-entry-save');
    assert(await page.locator('.manual-entry-close').isDisabled());assert(await page.locator('.manual-entry-cancel').isDisabled());
    await page.locator('.manual-entry-close').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    await page.keyboard.press('Escape');assert(await page.locator('.manual-entry-overlay').isVisible());assert.deepEqual(accounting(await state()),beforeManualWait);
    await waitForRejectedSave('.manual-entry-error');assert(await page.locator('.manual-entry-close').isEnabled());
    await click('.manual-entry-close');assert(await page.locator('.manual-entry-overlay').isHidden());assert(await focus('.analysis-add'));
    assert.deepEqual(await snap(),beforeManualWait);
    passed('manual close/Escape cannot dismiss an in-flight save; rejection restores closing without adding usage or history');

    const deleteID=await deletion(),deleteBefore=await snap();await geometry('.record-delete-dialog');
    await page.locator('.record-delete-close').focus();await page.keyboard.press('Shift+Tab');assert(await focus('.record-delete-confirm'));
    await page.keyboard.press('Tab');assert(await focus('.record-delete-close'));
    await click('.record-delete-close');assert(await page.locator('.record-delete-overlay').isHidden());
    assert(await focus(`.record-delete-button[data-record-id="${deleteID}"]`));assert.deepEqual(await snap(),deleteBefore);
    await deletion();await page.locator('.record-delete-cancel').evaluate(button=>button.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,keyCode:229,bubbles:true,cancelable:true})));
    assert(await page.locator('.record-delete-overlay').isVisible());await page.keyboard.press('Escape');
    assert(await page.locator('.record-delete-overlay').isHidden());assert(await page.locator('.analysis-panel').isVisible());
    assert(await focus(`.record-delete-button[data-record-id="${deleteID}"]`));assert.deepEqual(await snap(),deleteBefore);
    passed('delete close/Escape preserve the record and input history, return row focus, trap Tab and ignore IME');

    await deletion();const beforeDeleteWait=await snap();await delaySave();await click('.record-delete-confirm');
    assert(await page.locator('.record-delete-close').isDisabled());assert(await page.locator('.record-delete-cancel').isDisabled());
    await page.locator('.record-delete-close').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    await page.keyboard.press('Escape');assert(await page.locator('.record-delete-overlay').isVisible());assert.deepEqual(accounting(await state()),beforeDeleteWait);
    await waitForRejectedSave('.record-delete-error');assert(await page.locator('.record-delete-close').isEnabled());
    await click('.record-delete-close');assert(await page.locator('.record-delete-overlay').isHidden());
    assert(await focus(`.record-delete-button[data-record-id="${deleteID}"]`));assert.deepEqual(await snap(),beforeDeleteWait);
    passed('delete close/Escape remain blocked during save ACK and work after rejection without deleting anything');
    assert.deepEqual(errors,[]);console.log(`Passed ${checks} dialog-close UI groups.`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
