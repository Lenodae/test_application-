const completeTestCheckIn = require('./complete_test_checkin.cjs');
// Isolated native preference contract; never accesses the user's app or data.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const BASE = new Date('2026-11-30T12:00:00+08:00');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const checks = [], errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 506, height: 1100 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const key = 'shortcut-test-prefs', stateKey = 'shortcut-test-state';
      // Legacy preferences intentionally lack settingsShortcut and effective keys.
      window.__hostPreferences = JSON.parse(localStorage.getItem(key) || '{"widgetShortcut":"ctrl-alt-l","timerShortcut":"ctrl-alt-t","alwaysOnTop":false}');
      window.__nativePreferences = { ...window.__hostPreferences };
      window.__nativeInitialState = JSON.parse(localStorage.getItem(stateKey) || 'null');
      window.__requests = []; window.__mode = 'auto'; window.__statusMessages = [];
      window.__finish = (request, ok) => {
        if (ok) {
          window.__hostPreferences = { ...request.preferences,
            effectiveWidgetShortcut: request.preferences.widgetShortcut,
            effectiveTimerShortcut: request.preferences.timerShortcut,
            effectiveSettingsShortcut: request.preferences.settingsShortcut, error: '' };
          localStorage.setItem(key, JSON.stringify(window.__hostPreferences));
        }
        window.attentionNative.resolvePreferences({ requestId: request.requestId, ok, preferences: { ...window.__hostPreferences }, error: ok ? undefined : '隔离测试：组合已被占用' });
      };
      window.webkit = { messageHandlers: { native: { postMessage(message) {
        if (message.type === 'save') {
          localStorage.setItem(stateKey, JSON.stringify(message.state));
          queueMicrotask(() => window.attentionNative.resolveStateSave({ requestId: message.requestId, ok: true }));
        } else if (message.type === 'preferences') {
          window.__requests.push(message);
          if (window.__mode === 'auto') queueMicrotask(() => window.__finish(message, true));
        } else if (message.type === 'status') window.__statusMessages.push(message);
      } } } };
    });
    await page.clock.install({ time: BASE }); await page.clock.pauseAt(BASE);
    await page.goto(pathToFileURL(path.join(ROOT, 'Mac小组件/Web/index.html')).href);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canToggleTimer), true);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canOpenSettings), false);
    checks.push('An unanswered daily form blocks Settings while retaining the timer shortcut route that brings the form forward');
    await completeTestCheckIn(page);
    const command = action => page.evaluate(async action => { window.attentionNative.command(action); await window.attentionNative.whenStateSaved(); }, action);
    const prefs = () => page.evaluate(() => window.attentionNative.getPreferences());
    const effectiveSettings = async () => (await prefs()).effectiveSettingsShortcut;
    const open = async () => { await command('settings'); await page.locator('[data-page=general]').click(); };
    const save = async () => { await page.locator('.save-button').click(); await page.locator('.settings-panel').waitFor({ state: 'hidden' }); await page.evaluate(() => window.attentionNative.whenStateSaved()); };

    await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-comma');
    assert.equal(await page.locator('#widget-shortcut').inputValue(), 'ctrl-alt-l');
    assert.equal(await page.locator('#timer-shortcut').inputValue(), 'ctrl-alt-t');
    assert.deepEqual(await page.locator('#settings-shortcut option').evaluateAll(nodes => nodes.map(n => n.value)), ['ctrl-alt-comma', 'ctrl-alt-s', 'none']);
    assert.equal(await page.locator('.native-shortcut-status').count(), 0);
    assert.equal(await page.locator('.shortcut-help').count(), 0);
    checks.push('Legacy preferences keep existing choices and supply the settings default without claiming unreported registration');

    await page.locator('#settings-shortcut').selectOption('ctrl-alt-s');
    await command('settings');
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-comma');
    await page.locator('.settings-collapse').click(); await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    await page.locator('.cancel-button').click(); await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-comma');
    checks.push('Repeated settings commands and collapse preserve drafts; Cancel discards unsaved shortcut changes');

    await page.locator('#settings-shortcut').selectOption('ctrl-alt-s');
    await command('toggleSettings');
    assert(await page.locator('.settings-panel').isHidden());
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-comma');
    assert.equal(await page.evaluate(() => window.openai.widgetState.privateContent.timer.running), false);
    await command('toggleSettings');
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    await command('settings');
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.equal(await page.evaluate(() => window.__requests.length), 0);
    assert(await page.locator('.native-preferences-note').isHidden());
    checks.push('The same toggleSettings command opens and collapses, keeps the unsaved draft, never resumes timing, and leaves settings idempotent');

    await page.locator('#settings-shortcut').selectOption('ctrl-alt-s');
    await page.evaluate(() => { window.__mode = 'hold'; });
    await page.locator('.save-button').click();
    assert(await page.locator('#settings-shortcut').isDisabled());
    assert(await page.locator('.settings-close').isDisabled());
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canToggleTimer), false);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canOpenSettings), false);
    await command('settings'); await command('toggleSettings'); await command('toggle');
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.equal(await page.evaluate(() => window.__requests.length), 1);
    assert.equal(await page.evaluate(() => window.openai.widgetState.privateContent.timer.running), false);
    await page.evaluate(() => window.__finish(window.__requests.at(-1), false));
    await page.waitForFunction(() => !document.querySelector('#settings-shortcut').disabled);
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-comma');
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.match(await page.locator('.settings-error').textContent(), /组合已被占用/);
    assert.equal(await page.locator('.native-shortcut-status').count(), 0);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canToggleTimer), true);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canOpenSettings), true);
    await page.evaluate(() => { window.__mode = 'auto'; }); await save();
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-s');
    await page.reload(); await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.equal(await effectiveSettings(), 'ctrl-alt-s');
    checks.push('ACK wait blocks duplicate commands; conflicts retain the old choice and draft; retry and reload preserve the registered selection');

    await page.locator('#settings-shortcut').selectOption('none');
    assert.equal(await effectiveSettings(), 'ctrl-alt-s');
    await save(); await open();
    assert.equal(await effectiveSettings(), 'none');
    await page.reload(); await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'none');
    assert.equal(await effectiveSettings(), 'none');
    checks.push('Disabling changes the effective shortcut only after successful save and persists on reload');

    await page.locator('[data-reset-setting="native:settingsShortcut"]').click();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-comma');
    assert.equal((await prefs()).settingsShortcut, 'none');
    assert.equal(await page.locator('#widget-shortcut').inputValue(), 'ctrl-alt-l');
    await page.locator('.cancel-button').click(); await open();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'none');
    await page.locator('[data-reset-setting="native:settingsShortcut"]').click(); await save();
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-comma');
    await open(); await page.locator('#settings-shortcut').selectOption('ctrl-alt-s'); await save();
    await open(); await page.locator('.reset-all-button').click();
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-comma');
    assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-s');
    await page.locator('.cancel-button').click(); assert.equal((await prefs()).settingsShortcut, 'ctrl-alt-s');
    await open(); await page.locator('.reset-all-button').click(); await save();
    const p = await prefs(); assert.equal(p.widgetShortcut, 'ctrl-alt-space'); assert.equal(p.timerShortcut, 'ctrl-alt-return'); assert.equal(p.settingsShortcut, 'ctrl-alt-comma');
    checks.push('Individual and all-settings resets include the third shortcut, respect Cancel, and commit only on save');

    await open();
    await page.evaluate(() => window.attentionNative.updatePreferences({ effectiveSettingsShortcut: 'none', error: '打开设置组合被其他应用占用' }));
    assert.equal(await effectiveSettings(), 'none');
    const note = page.locator('.native-preferences-note');
    assert(await note.isHidden());
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-comma');
    await page.locator('#settings-shortcut').selectOption('ctrl-alt-s');
    await page.evaluate(() => window.attentionNative.updatePreferences({ effectiveSettingsShortcut: 'ctrl-alt-comma', error: '' }));
    assert.equal(await page.locator('#settings-shortcut').inputValue(), 'ctrl-alt-s');
    assert.equal(await effectiveSettings(), 'ctrl-alt-comma');
    await page.evaluate(() => window.attentionNative.updatePreferences({ loginStatus: 'requiresApproval' }));
    assert(await note.isVisible());
    assert.match(await note.textContent(), /允许留白自动启动/);
    await page.evaluate(() => window.attentionNative.updatePreferences({ loginStatus: 'enabled' }));
    assert(await note.isHidden());
    checks.push('Runtime registration reports keep conflict details off the settings page without overwriting an unsaved draft');

    await page.locator('.cancel-button').click(); await command('toggle'); await page.clock.runFor(2000);
    assert.equal(await page.evaluate(() => window.openai.widgetState.privateContent.timer.running), true);
    await command('settings');
    assert(await page.locator('.settings-panel').isVisible());
    assert.equal(await page.evaluate(() => window.openai.widgetState.privateContent.timer.running), false);
    checks.push('The same native settings command opens the panel and preserves the documented pause-on-settings behavior');
    await page.locator('.cancel-button').click();
    await page.locator('.activity-launcher').click();
    await page.locator('.analysis-add').click();
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canToggleTimer), false);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canOpenSettings), false);
    await command('settings');
    assert(await page.locator('.settings-panel').isHidden());
    await page.locator('.manual-entry-close').click();
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canToggleTimer), true);
    assert.equal(await page.evaluate(() => window.__statusMessages.at(-1).canOpenSettings), true);
    checks.push('Modal visibility immediately updates the native command availability without waiting for a timer tick');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks, pageErrors: errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
