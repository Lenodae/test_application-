const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const html = fs.readFileSync(path.resolve(__dirname, '../src/Preview/attention-timer.html'), 'utf8');
const firstScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const context = vm.createContext({});
vm.runInContext(firstScript, context);
const { Timer, validateSettings } = context.AttentionTimerCore;
const now = new Date(2026, 10, 28, 12).getTime();
const plain = value => JSON.parse(JSON.stringify(value));
let groups = 0;
function check(label, fn) { fn(); groups++; console.log(`PASS ${label}`); }
function state(overrides = {}) { return { ...new Timer(undefined, now).serialize(), ...overrides }; }
function legacy(overrides = {}) { return state({ version: 1, ...overrides }); }
function same(actual, expected, message) { assert.deepEqual(plain(actual), plain(expected), message); }

check('legacy 04:00 moves once to 07:00 without refunding use, while custom times survive reload', () => {
  const at = (day, hour) => new Date(2026, 10, day, hour).getTime();
  const saved = state({ cycleStartMs: at(27, 4), cycleEndMs: at(28, 4), focusUsedSeconds: 7200,
    settings: { budgetMinutes: 240, resetTime: '04:00' }, activeSettings: { budgetMinutes: 240, resetTime: '04:00' } });
  delete saved.resetTimeDefaultsVersion;
  const timer = new Timer(saved, at(28, 6));
  assert.equal(timer.view().cycleStartMs, at(27, 4));
  assert.equal(timer.view().nextResetMs, at(28, 7));
  assert.equal(new Timer(timer.serialize(), at(28, 6)).view().usedSeconds, 7200);
  timer.tick(at(28, 7), 0);
  assert.equal(timer.view().usedSeconds, 0);
  assert.equal(timer.view().nextResetMs, at(29, 7));
  assert.equal(timer.view().running, false);
  for (const custom of ['04:00', '08:30']) {
    timer.updateSettings({resetTime: custom}, at(28, 8));
    assert.equal(new Timer(timer.serialize(), at(28, 8)).view().settings.resetTime, custom);
  }
  saved.settings.resetTime = '08:30';
  const pending = new Timer(saved, at(28, 3)).view();
  assert.equal(pending.nextResetMs, at(28, 4));
  assert.equal(pending.pendingSettings.resetTime, '08:30');
});

check('empty-task start, elapsed seconds, pause and reload preserve all four hours', () => {
  const timer = new Timer(undefined, now);
  assert.equal(timer.serialize().version, 2);
  assert.equal(timer.view().focusBudgetSeconds, 14400);
  assert.equal(timer.view().focusRemainingSeconds, 14400);
  assert.equal(timer.view().recoveryBudgetSeconds, 0);
  assert.equal(timer.view().recoveryRemainingSeconds, 0);
  assert.equal(timer.start(now), true, 'An empty task must not block the switch');
  timer.tick(now + 1250, 1250);
  assert.equal(timer.view().remainingSeconds, 14398.75);
  timer.pause(now + 1250);
  timer.tick(now + 2250, 1000);
  assert.equal(timer.view().remainingSeconds, 14398.75);
  const reload = new Timer(timer.serialize(), now + 2250);
  assert.equal(reload.view().remainingSeconds, 14398.75);
  assert.equal(reload.view().running, false);
});

check('210 minutes is ordinary focus; 240 minutes exhausts without a recovery phase or restart', () => {
  const timer = new Timer(state({ focusUsedSeconds: 12599.5 }), now);
  const credits = [];
  timer.onCredit = entry => credits.push(entry);
  assert.equal(timer.start(now), true);
  timer.tick(now + 1000, 1000);
  assert.equal(timer.view().focusUsedSeconds, 12600.5);
  assert.equal(timer.view().remainingSeconds, 1799.5);
  assert.equal(timer.view().phase, 'focus');
  assert.equal(timer.view().focusLocked, false);
  assert.equal(timer.view().running, true);
  timer.tick(now + 1801000, 1800000);
  assert.equal(timer.view().focusUsedSeconds, 14400);
  assert.equal(timer.view().remainingSeconds, 0);
  assert.equal(timer.view().phase, 'exhausted');
  assert.equal(timer.view().focusLocked, true);
  assert.equal(timer.view().running, false);
  assert.equal(timer.view().recoveryUsedSeconds, 0);
  assert.equal(timer.start(now + 1801000), false);
  timer.tick(now + 3601000, 1800000);
  assert.equal(timer.view().usedSeconds, 14400);
  assert.equal(credits.reduce((sum, entry) => sum + entry.seconds, 0), 1800.5);
  assert(credits.every(entry => entry.phase === 'focus'));
});

check('ring preview is pure, uses a 30 minute minimum and has no reserved allowance', () => {
  const timer = new Timer(undefined, now);
  const original = timer.serialize();
  assert.equal(timer.previewRemainingMinutes(0).budgetMinutes, 30);
  assert.equal(timer.previewRemainingMinutes(120).budgetMinutes, 120);
  same(timer.serialize(), original);
  assert.equal(timer.adjustRemainingMinutes(120, now).remainingSeconds, 7200);
  assert.equal(timer.view().settings.budgetMinutes, 240);
  timer.updateSettings({ resetTime: '05:00' }, now);
  assert.equal(timer.view().budgetMinutes, 120);
  timer.updateSettings({ resetTime: '04:00' }, now);
  timer.start(now);
  timer.tick(now + 3600250, 3600250);
  const used = timer.view().usedSeconds;
  const reduced = timer.adjustRemainingMinutes(0, now + 3600250);
  assert.equal(reduced.usedSeconds, used);
  assert.equal(reduced.remainingSeconds, 59.75, 'Minute snapping leaves only the fractional minute');
  assert.equal(reduced.running, false);
  const expanded = timer.adjustRemainingMinutes(240, now + 3600250);
  assert.equal(expanded.budgetMinutes, 240);
  assert.equal(expanded.remainingSeconds, 14400 - used);
  assert.equal(expanded.settings.budgetMinutes, 240);
  const beforeInvalid = timer.serialize();
  for (const input of [NaN, Infinity, '30', undefined]) assert.throws(() => timer.adjustRemainingMinutes(input, now));
  same(timer.serialize(), beforeInvalid);
  const nextCycle = new Timer(timer.serialize(), timer.view().nextResetMs);
  assert.equal(nextCycle.view().remainingSeconds, 14400);

  const oldRecovery = new Timer(legacy({ focusUsedSeconds: 3600, recoveryUsedSeconds: 600 }), now);
  assert.equal(oldRecovery.previewRemainingMinutes(60).budgetMinutes, 120, 'Old recovery is excluded from focus budget previews');
  assert.equal(oldRecovery.adjustRemainingMinutes(0, now).remainingSeconds, 0);
  assert.equal(oldRecovery.view().usedSeconds, 4200);
  assert.equal(oldRecovery.view().focusLocked, true, 'An exact-minute reduction to spent focus locks the cycle');
});

check('manual focus retains Mac/manual accounting, failed-candidate isolation and input validation', () => {
  const timer = new Timer(undefined, now);
  timer.setTask('阅读', now);
  const credits = [];
  timer.onCredit = event => credits.push(event);
  timer.start(now);
  timer.tick(now + 12500, 12500);
  timer.pause(now + 12500);
  const initial = timer.serialize();
  timer.addManualUsage({ phase: 'focus', seconds: 90 }, now + 12500);
  assert.equal(timer.view().usedSeconds, 102.5);
  assert.equal(timer.view().manualUsedSeconds, 90);
  assert.equal(timer.view().manualFocusUsedSeconds, 90);
  assert.equal(timer.view().manualRecoveryUsedSeconds, 0);
  assert.equal(timer.view().macUsedSeconds, 12.5);
  assert.equal(timer.view().remainingSeconds, 14400 - 102.5);
  assert.equal(timer.view().task, initial.task);
  same(timer.view().settings, initial.settings);
  assert.equal(credits.length, 1, 'Manual usage never emits automatic Mac credit');
  const reload = new Timer(timer.serialize(), now + 13000);
  same(reload.view(), timer.view());
  for (const invalid of [null, {}, { phase: 'recovery', seconds: 30 }, { phase: 'invalid', seconds: 1 },
    ...[0, -1, 0.5, NaN, Infinity, '60'].map(seconds => ({ phase: 'focus', seconds }))]) {
    const before = timer.serialize();
    assert.throws(() => timer.addManualUsage(invalid, now + 13000));
    same(timer.serialize(), before);
  }
  assert.throws(() => timer.addManualUsage({ phase: 'focus', seconds: 1 }, NaN));
  timer.start(now + 13000);
  const running = timer.serialize();
  assert.throws(() => timer.addManualUsage({ phase: 'focus', seconds: 1 }, now + 13001), /先暂停/);
  same(timer.serialize(), running);
  timer.pause(now + 13001);
  const beforeCandidate = timer.serialize();
  const candidate = new Timer(beforeCandidate, now + 13001);
  candidate.addManualUsage({ phase: 'focus', seconds: 300 }, now + 13001);
  same(timer.serialize(), beforeCandidate, 'Discarding a save candidate preserves the live timer');
  assert.equal(candidate.view().usedSeconds, timer.view().usedSeconds + 300);
});

check('fractional live credit stops exactly at the full focus budget and manual overage remains real', () => {
  const timer = new Timer(undefined, now);
  timer.setTodayBudget(60, now);
  timer.start(now);
  timer.tick(now + 750, 750);
  timer.pause(now + 750);
  timer.addManualUsage({ phase: 'focus', seconds: 3599 }, now + 750);
  assert.equal(timer.view().focusRemainingSeconds, 0.25);
  timer.start(now + 750);
  timer.tick(now + 1750, 1000);
  assert.equal(timer.view().focusUsedSeconds, 3600);
  assert.equal(timer.view().manualUsedSeconds, 3599);
  assert.equal(timer.view().macUsedSeconds, 1);
  assert.equal(timer.view().remainingSeconds, 0);
  assert.equal(timer.view().phase, 'exhausted');
  timer.addManualUsage({ phase: 'focus', seconds: 1 }, now + 1750);
  assert.equal(timer.view().focusUsedSeconds, 3601);
  assert.equal(timer.view().focusOverBudgetSeconds, 1);
  assert.equal(timer.view().remainingSeconds, 0);
  assert.equal(timer.start(now + 1750), false);
});

check('3.5h and 4.5h manual records keep their full duration beyond the four hour budget', () => {
  for (const minutes of [210, 270]) {
    const timer = new Timer(state({ focusUsedSeconds: 182 * 60 }), now);
    assert.equal(timer.view().remainingSeconds, 58 * 60);
    timer.addManualUsage({ phase: 'focus', seconds: minutes * 60 }, now);
    const view = timer.view();
    assert.equal(view.focusUsedSeconds, (182 + minutes) * 60);
    assert.equal(view.manualFocusUsedSeconds, minutes * 60);
    assert.equal(view.macUsedSeconds, 182 * 60);
    assert.equal(view.budgetUsedSeconds, 240 * 60);
    assert.equal(view.focusOverBudgetSeconds, (182 + minutes - 240) * 60);
    assert.equal(view.overBudgetSeconds, view.focusOverBudgetSeconds);
    assert.equal(view.budgetUsedSeconds + view.overBudgetSeconds, view.usedSeconds);
    assert.equal(view.remainingSeconds, 0);
    assert.equal(view.recoveryRemainingSeconds, 0);
    assert.equal(view.phase, 'exhausted');
    assert.equal(view.focusLocked, true);
    assert.equal(view.canChooseInitialBudget, false);
    const reload = new Timer(timer.serialize(), now);
    same(reload.view(), view);
    for (const budget of [30, 60, 240]) {
      assert.throws(() => reload.setTodayBudget(budget, now), /专注额度已用完/);
      assert.throws(() => reload.adjustRemainingMinutes(budget, now), /专注额度已用完/);
    }
    const credits = [];
    reload.onCredit = event => credits.push(event);
    assert.equal(reload.start(now), false);
    reload.tick(now + 3600000, 3600000);
    assert.equal(reload.view().usedSeconds, view.usedSeconds);
    assert.equal(reload.view().recoveryUsedSeconds, 0);
    assert.equal(credits.length, 0);
  }
  const exact = new Timer(undefined, now);
  exact.addManualUsage({ phase: 'focus', seconds: 14400 }, now);
  assert.equal(exact.view().focusLocked, true, 'A manual four hours also exhausts the allowance');
  assert.equal(exact.view().overBudgetSeconds, 0);
  assert.equal(exact.start(now), false);
});

check('version 1 migrates its old lock once, preserving old recovery and actual source totals', () => {
  const saved = legacy({ focusUsedSeconds: 12600, recoveryUsedSeconds: 1800,
    manualFocusUsedSeconds: 3600, manualRecoveryUsedSeconds: 600, focusLocked: true, running: true });
  const timer = new Timer(saved, now);
  assert.equal(timer.serialize().version, 2);
  assert.equal(saved.version, 1, 'Migration does not mutate the supplied persisted object');
  assert.equal(timer.view().focusLocked, false, 'The old 210 minute lock is re-evaluated against 240');
  assert.equal(timer.view().running, false);
  assert.equal(timer.view().remainingSeconds, 1800);
  assert.equal(timer.view().usedSeconds, 14400);
  assert.equal(timer.view().manualUsedSeconds, 4200);
  assert.equal(timer.view().macUsedSeconds, 10200);
  assert.equal(timer.view().budgetUsedSeconds, 12600);
  assert.equal(timer.view().overBudgetSeconds, 0);
  const credits = [];
  timer.onCredit = entry => credits.push(entry);
  timer.start(now);
  timer.tick(now + 1800000, 1800000);
  assert.equal(timer.view().focusUsedSeconds, 14400);
  assert.equal(timer.view().recoveryUsedSeconds, 1800);
  assert.equal(timer.view().manualRecoveryUsedSeconds, 600);
  assert.equal(timer.view().usedSeconds, 16200, 'Historical recovery remains actual time, not invented focus');
  assert.equal(timer.view().focusLocked, true);
  assert.equal(credits.length, 1);
  assert.equal(credits[0].phase, 'focus');
  assert.equal(credits[0].seconds, 1800);
  same(new Timer(timer.serialize(), now + 1800000).view(), timer.view());
  for (const spent of [14400, 27120]) {
    const migrated = new Timer(legacy({ focusUsedSeconds: spent, focusLocked: false }), now);
    assert.equal(migrated.view().focusLocked, true);
    assert.equal(migrated.view().focusUsedSeconds, spent);
    assert.equal(migrated.start(now), false);
  }
  const oldSmall = legacy({ activeSettings: { budgetMinutes: 30, resetTime: '04:00' }, focusLocked: true });
  const newSmall = new Timer(oldSmall, now);
  assert.equal(newSmall.view().focusLocked, false, 'Old recovery-only plans become 30 minute focus plans');
  assert.equal(newSmall.view().remainingSeconds, 1800);
  assert.equal(newSmall.start(now), true);
});

check('version 2 locks survive reload, pause, budget changes and previously migrated states', () => {
  const timer = new Timer(legacy({ focusUsedSeconds: 12600, focusLocked: true }), now);
  assert.equal(timer.view().focusLocked, false);
  timer.setTodayBudget(210, now);
  assert.equal(timer.view().focusLocked, true);
  const persisted = timer.serialize();
  const reload = new Timer(persisted, now);
  assert.equal(reload.view().focusLocked, true, 'A migrated state is not re-migrated at each reload');
  const restored = new Timer({ ...persisted, activeSettings: { ...persisted.activeSettings, budgetMinutes: 240 } }, now);
  assert.equal(restored.view().remainingSeconds, 0, 'A persisted v2 lock wins over a larger budget value');
  const snapshot = restored.serialize();
  for (const target of [0, 30, 120, 240]) {
    assert.throws(() => restored.setTodayBudget(Math.max(30, target), now), /下次刷新/);
    assert.throws(() => restored.adjustRemainingMinutes(target, now), /下次刷新/);
    const preview = restored.previewRemainingMinutes(target);
    assert.equal(preview.budgetMinutes, 240);
    assert.equal(preview.remainingSeconds, 0);
    assert.equal(preview.minBudget, 240);
    assert.equal(preview.maxBudget, 240);
  }
  same(restored.serialize(), snapshot);
  assert.equal(restored.start(now), false);
  restored.pause(now);
  assert.equal(restored.start(now), false);
  restored.addManualUsage({ phase: 'focus', seconds: 7200 }, now);
  assert.equal(restored.view().focusUsedSeconds, 19800);
  assert.equal(restored.start(now), false);
  const emptyLock = new Timer(state({ focusLocked: true }), now);
  emptyLock.updateSettings({ budgetMinutes: 120 }, now);
  assert.equal(emptyLock.view().budgetMinutes, 240, 'Future settings do not clear even an empty persisted lock');
  assert.equal(emptyLock.view().settings.budgetMinutes, 120);
  assert.equal(emptyLock.start(now), false);
});

check('lowering a budget locks immediately without refunds, and future settings apply only after refresh', () => {
  const timer = new Timer(undefined, now);
  timer.start(now);
  timer.tick(now + 7200000, 7200000);
  timer.pause(now + 7200000);
  timer.addManualUsage({ phase: 'focus', seconds: 1800 }, now + 7200000);
  const used = timer.view().usedSeconds;
  timer.setTodayBudget(60, now + 7200000);
  assert.equal(timer.view().usedSeconds, used);
  assert.equal(timer.view().budgetUsedSeconds, 3600);
  assert.equal(timer.view().overBudgetSeconds, 5400);
  assert.equal(timer.view().remainingSeconds, 0);
  assert.equal(timer.view().focusLocked, true);
  const boundary = timer.view().nextResetMs;
  timer.updateSettings({ budgetMinutes: 240, resetTime: '02:00' }, now + 7200000);
  assert.equal(timer.view().budgetMinutes, 60);
  assert.equal(timer.view().nextResetMs, boundary);
  assert.equal(timer.view().settings.budgetMinutes, 240);
  assert.equal(new Timer(timer.serialize(), boundary - 1).view().focusLocked, true);
  const next = new Timer(timer.serialize(), boundary);
  assert.equal(next.view().focusLocked, false);
  assert.equal(next.view().focusRemainingSeconds, 14400);
  assert.equal(next.view().usedSeconds, 0);
  assert.equal(next.view().resetTime, '02:00');
  assert.equal(next.view().running, false);
  assert.equal(next.start(boundary), true);
});

check('legacy totals and source splits stay bounded without losing valid 49 hour records', () => {
  const old = new Timer(legacy({ focusUsedSeconds: 1200, recoveryUsedSeconds: 600 }), now);
  assert.equal(old.view().manualUsedSeconds, 0);
  assert.equal(old.view().macUsedSeconds, 1800);
  const malformed = new Timer(legacy({ focusUsedSeconds: 1200, recoveryUsedSeconds: 600,
    manualFocusUsedSeconds: 99999, manualRecoveryUsedSeconds: 99999 }), now);
  assert.equal(malformed.view().manualUsedSeconds, 1800);
  assert.equal(malformed.view().macUsedSeconds, 0);
  const negative = new Timer(legacy({ focusUsedSeconds: 1200, recoveryUsedSeconds: 600,
    manualFocusUsedSeconds: -1, manualRecoveryUsedSeconds: NaN }), now);
  assert.equal(negative.view().manualUsedSeconds, 0);
  const transitionState = state({ cycleStartMs: now - 48 * 3600000, cycleEndMs: now + 3600000 });
  const transition = new Timer(transitionState, now);
  transition.addManualUsage({ phase: 'focus', seconds: 49 * 3600 }, now);
  assert.equal(new Timer(transition.serialize(), now).view().usedSeconds, 49 * 3600);
  const full = transition.serialize();
  assert.throws(() => transition.addManualUsage({ phase: 'focus', seconds: 1 }, now), /周期/);
  same(transition.serialize(), full);
  const withLegacy = new Timer({ ...transitionState, version: 1, focusUsedSeconds: 48 * 3600, recoveryUsedSeconds: 3600 }, now);
  assert.equal(withLegacy.view().usedSeconds, 49 * 3600);
  assert.equal(withLegacy.view().recoveryUsedSeconds, 3600);
  assert.throws(() => withLegacy.addManualUsage({ phase: 'focus', seconds: 1 }, now), /周期/);
  const ordinary = new Timer(undefined, now);
  assert.throws(() => ordinary.addManualUsage({ phase: 'focus', seconds: 49 * 3600 }, now), /周期/);
  const corrupt = new Timer({ ...transitionState, focusUsedSeconds: 1e100, recoveryUsedSeconds: 1e100, manualFocusUsedSeconds: 1e100 }, now);
  assert.equal(corrupt.view().usedSeconds, 49 * 3600);
  assert.equal(corrupt.view().manualFocusUsedSeconds, 49 * 3600);
  const nonFinite = new Timer({ ...transitionState, focusUsedSeconds: Infinity, recoveryUsedSeconds: NaN }, now);
  assert.equal(nonFinite.view().usedSeconds, 0);
  const invalidBounds = new Timer({ ...transitionState, cycleEndMs: now + 2 * 3600000, focusUsedSeconds: 1e100 }, now);
  assert(invalidBounds.view().usedSeconds <= 25 * 3600);
  const next = new Timer(withLegacy.serialize(), withLegacy.view().nextResetMs);
  for (const key of ['usedSeconds', 'focusUsedSeconds', 'recoveryUsedSeconds', 'manualUsedSeconds', 'manualFocusUsedSeconds', 'manualRecoveryUsedSeconds', 'budgetUsedSeconds', 'overBudgetSeconds']) {
    assert.equal(next.view()[key], 0);
  }
  assert.equal(next.view().remainingSeconds, 14400);
  assert.equal(next.view().running, false);
});

check('refresh credits only the old boundary and never auto-starts a new cycle', () => {
  const saved = state({ focusUsedSeconds: 3600 });
  const start = saved.cycleEndMs - 500;
  const timer = new Timer(saved, start);
  const credits = [];
  timer.onCredit = entry => credits.push(entry);
  timer.start(start);
  timer.tick(start + 1000, 1000);
  assert.equal(credits.length, 1);
  assert.equal(credits[0].phase, 'focus');
  assert.equal(credits[0].seconds, 0.5);
  assert.equal(credits[0].endMs, saved.cycleEndMs);
  assert.equal(timer.view().usedSeconds, 0);
  assert.equal(timer.view().remainingSeconds, 14400);
  assert.equal(timer.view().running, false);
  const exhausted = new Timer(state({ focusUsedSeconds: 27120 }), start);
  assert.equal(exhausted.start(start), false);
  exhausted.tick(start + 1000, 1000);
  assert.equal(exhausted.view().focusLocked, false);
  assert.equal(exhausted.view().usedSeconds, 0);
  assert.equal(exhausted.view().running, false);
});

check('30 minute minimum is usable focus, and invalid settings remain rejected', () => {
  const timer = new Timer(undefined, now);
  timer.setTodayBudget(30, now);
  assert.equal(timer.view().focusLocked, false);
  assert.equal(timer.view().focusRemainingSeconds, 1800);
  assert.equal(timer.start(now), true);
  timer.tick(now + 1800000, 1800000);
  assert.equal(timer.view().focusUsedSeconds, 1800);
  assert.equal(timer.view().recoveryUsedSeconds, 0);
  assert.equal(timer.view().phase, 'exhausted');
  assert.equal(timer.start(now + 1800000), false);
  timer.updateSettings({ budgetMinutes: 240 }, now + 1800000);
  assert.equal(timer.view().budgetMinutes, 30);
  assert.equal(new Timer(timer.serialize(), timer.view().nextResetMs).view().remainingSeconds, 14400);
  for (const budget of [0, 29, 241, NaN, Infinity, 30.5, '240']) {
    assert.throws(() => validateSettings({ budgetMinutes: budget, resetTime: '04:00' }));
  }
  for (const time of ['', '24:00', '4:00', '04:60']) {
    assert.throws(() => validateSettings({ budgetMinutes: 240, resetTime: time }));
  }
});
function record(timer, overrides = {}) {
  return { id: 'refund-record', cycleStartMs: timer.view().cycleStartMs, phase: 'focus',
    source: 'mac', focusSeconds: 60, recoverySeconds: 0, startMs: now - 3600000, endMs: now, ...overrides };
}

check('deletion refunds actual seconds by source without changing budgets, task or pause intent', () => {
  const timer = new Timer(state({ task: '保留任务', focusUsedSeconds: 1200.75, manualFocusUsedSeconds: 600 }), now);
  const original = timer.serialize();
  same(timer.refundRecord(record(timer, { focusSeconds: 300.25 }), now), { focusSeconds: 300.25, recoverySeconds: 0, totalSeconds: 300.25 });
  assert.equal(timer.view().focusUsedSeconds, 900.5);
  assert.equal(timer.view().manualFocusUsedSeconds, 600);
  assert.equal(timer.view().macUsedSeconds, 300.5);
  assert.equal(timer.view().remainingSeconds, 14400 - 900.5);
  timer.refundRecord(record(timer, { source: 'manual', focusSeconds: 200 }), now);
  assert.equal(timer.view().manualFocusUsedSeconds, 400);
  assert.equal(timer.view().macUsedSeconds, 300.5);
  same(timer.serialize().settings, original.settings);
  same(timer.serialize().activeSettings, original.activeSettings);
  assert.equal(timer.view().task, original.task);
  assert.equal(timer.view().running, false);
  same(new Timer(timer.serialize(), now).view(), timer.view());
});

check('refunds cannot consume another source bucket or create negative usage', () => {
  const timer = new Timer(state({ focusUsedSeconds: 1200, manualFocusUsedSeconds: 1000,
    recoveryUsedSeconds: 100, manualRecoveryUsedSeconds: 80 }), now);
  assert.equal(timer.refundRecord(record(timer, { focusSeconds: 900 }), now).totalSeconds, 200);
  assert.equal(timer.view().focusUsedSeconds, 1000);
  assert.equal(timer.view().manualFocusUsedSeconds, 1000);
  assert.equal(timer.refundRecord(record(timer, { focusSeconds: 100 }), now).totalSeconds, 0);
  assert.equal(timer.refundRecord(record(timer, { source: 'manual', focusSeconds: 2000 }), now).totalSeconds, 1000);
  assert.equal(timer.view().focusUsedSeconds, 0);
  const focusBalance = timer.view().remainingSeconds;
  assert.equal(timer.refundRecord(record(timer, { phase: 'recovery', focusSeconds: 0, recoverySeconds: 90 }), now).totalSeconds, 20);
  assert.equal(timer.view().manualRecoveryUsedSeconds, 80);
  assert.equal(timer.view().remainingSeconds, focusBalance);
  assert.equal(timer.refundRecord(record(timer, { phase: 'recovery', source: 'manual', focusSeconds: 0, recoverySeconds: 80 }), now).totalSeconds, 80);
  assert.equal(timer.view().usedSeconds, 0);
});

check('refund reopens exhausted focus only when corrected use falls below its unchanged budget', () => {
  const timer = new Timer(state({ focusUsedSeconds: 15000, manualFocusUsedSeconds: 1000, focusLocked: true }), now);
  timer.refundRecord(record(timer, { source: 'manual', focusSeconds: 600 }), now);
  assert.equal(timer.view().focusLocked, true);
  assert.equal(timer.view().remainingSeconds, 0);
  timer.refundRecord(record(timer, { focusSeconds: 0.5 }), now);
  assert.equal(timer.view().focusLocked, false);
  assert.equal(timer.view().remainingSeconds, 0.5);
  assert.equal(timer.view().running, false);
  assert.equal(new Timer(timer.serialize(), now).view().remainingSeconds, 0.5);
  assert.equal(timer.start(now), true);
  const locked = new Timer(state({ focusUsedSeconds: 14400, manualFocusUsedSeconds: 14400, focusLocked: true }), now);
  locked.refundRecord(record(locked), now);
  assert.equal(locked.view().focusLocked, true, 'No actual source refund cannot unlock focus');
});

check('other cycles and invalid elapsed values never refund the current ledger', () => {
  const timer = new Timer(state({ focusUsedSeconds: 1000 }), now);
  const original = timer.serialize();
  for (const entry of [null, {}, record(timer, { cycleStartMs: timer.view().cycleStartMs - 86400000 }),
    record(timer, { cycleStartMs: timer.view().cycleStartMs + 1 }),
    ...[NaN, Infinity, -1, 0, '60'].map(focusSeconds => record(timer, { focusSeconds }))]) {
    assert.equal(timer.refundRecord(entry, now).totalSeconds, 0);
    same(timer.serialize(), original);
  }
  const old = record(timer);
  const next = timer.view().nextResetMs;
  assert.equal(timer.refundRecord(old, next).totalSeconds, 0);
  timer.addManualUsage({ phase: 'focus', seconds: 120 }, next + 120000);
  assert.equal(timer.refundRecord(old, next + 120000).totalSeconds, 0);
  assert.equal(timer.view().focusUsedSeconds, 120);
});

check('candidate save isolation and live refund preserve concurrent ticks without double deletion', () => {
  const journalScript = fs.readFileSync(path.resolve(__dirname, '../src/Preview/task-journal.js'), 'utf8');
  vm.runInContext(journalScript, context);
  const Journal = context.AttentionTaskJournal.Journal;
  const timer = new Timer(undefined, now - 120000);
  const journal = new Journal(undefined, now - 120000);
  timer.onCredit = event => journal.credit(event);
  timer.onStop = () => journal.stop();
  timer.start(now - 120000);
  timer.tick(now - 60000, 60000);
  timer.pause(now - 60000);
  const id = journal.serialize().entries[0].id;
  timer.start(now - 60000);
  timer.tick(now, 60000);
  const candidateJournal = new Journal(journal.serialize(), now);
  const removed = candidateJournal.remove(id);
  const candidateTimer = new Timer(timer.serialize(), now);
  candidateTimer.refundRecord(removed.entry, now);
  assert.equal(timer.view().focusUsedSeconds, 120, 'Pending or failed save leaves live ledger unchanged');
  assert.equal(journal.serialize().entries.length, 2);
  assert.equal(candidateTimer.view().focusUsedSeconds, 60);
  timer.tick(now + 2000, 2000);
  const liveRemoval = journal.remove(id);
  timer.refundRecord(liveRemoval.entry, now + 2000);
  assert.equal(timer.view().focusUsedSeconds, 62);
  assert.equal(timer.view().running, true);
  assert.equal(journal.serialize().entries.length, 1);
  assert.equal(journal.serialize().entries[0].focusSeconds, 62);
  assert.equal(journal.remove(id), null, 'Repeated deletion cannot produce another refund entry');
});

check('exhaustion or refresh during ACK cannot restart timing or refund the wrong cycle', () => {
  const timer = new Timer(state({ focusUsedSeconds: 14399 }), now);
  const entry = record(timer, { focusSeconds: 120 });
  timer.start(now);
  const candidate = new Timer(timer.serialize(), now);
  candidate.refundRecord(entry, now);
  timer.tick(now + 2000, 2000);
  assert.equal(timer.view().focusLocked, true);
  assert.equal(timer.view().running, false);
  timer.refundRecord(entry, now + 2000);
  assert.equal(timer.view().remainingSeconds, 120);
  assert.equal(timer.view().focusLocked, false);
  assert.equal(timer.view().running, false, 'A refund does not restart a segment stopped during ACK');
  const boundary = timer.view().nextResetMs;
  const next = new Timer(timer.serialize(), boundary);
  next.start(boundary);
  next.tick(boundary + 2000, 2000);
  assert.equal(next.refundRecord(entry, boundary + 2000).totalSeconds, 0);
  assert.equal(next.view().focusUsedSeconds, 2);
  assert.equal(next.view().running, true);
});

check('explicit cancellation includes exactly 30 seconds and retains longer runs in full', () => {
  for (const seconds of [0, 0.001, 29.999, 30, 30.001, 31]) {
    const timer = new Timer(state({ focusUsedSeconds: 600, manualFocusUsedSeconds: 120, task: '阅读' }), now);
    let discarded = 0;
    timer.onDiscardRun = () => discarded++;
    timer.start(now);
    timer.tick(now + seconds * 1000, seconds * 1000);
    assert.equal(timer.cancel(now + seconds * 1000), seconds <= 30);
    assert(Math.abs(timer.view().focusUsedSeconds - (seconds <= 30 ? 600 : 600 + seconds)) < 1e-9);
    assert.equal(timer.view().manualFocusUsedSeconds, 120);
    assert.equal(timer.view().task, '阅读');
    assert.equal(timer.view().running, false);
    assert.equal(discarded, seconds <= 30 ? 1 : 0);
    const before = timer.serialize();
    assert.equal(timer.cancel(now + seconds * 1000), false);
    same(timer.serialize(), before, 'Repeated cancellation cannot refund twice');
  }
});

check('run threshold counts trusted time across sleep gaps and repeated start cannot reset it', () => {
  const timer = new Timer(undefined, now);
  timer.start(now);
  timer.tick(now + 20000, 20000);
  timer.tick(now + 120000, 0);
  timer.start(now + 120000);
  timer.tick(now + 131000, 11000);
  assert.equal(timer.cancel(now + 131000), false);
  assert.equal(timer.view().focusUsedSeconds, 31);
  timer.start(now + 132000);
  timer.tick(now + 134000, 2000);
  assert.equal(timer.cancel(now + 134000), true);
  assert.equal(timer.view().focusUsedSeconds, 31, 'A new accidental run does not erase the previous run');
});

check('ordinary pauses, reloads, automatic exhaustion and cycle rollover preserve short work', () => {
  const timer = new Timer(undefined, now);
  timer.start(now); timer.tick(now + 1000, 1000); timer.pause(now + 1000);
  assert.equal(timer.cancel(now + 1000), false);
  assert.equal(timer.view().focusUsedSeconds, 1);
  const reload = new Timer(timer.serialize(), now + 2000);
  assert.equal(reload.cancel(now + 2000), false);
  assert.equal(reload.view().focusUsedSeconds, 1);
  const exhausted = new Timer(state({ focusUsedSeconds: 14399 }), now);
  exhausted.start(now); exhausted.tick(now + 1000, 1000);
  assert.equal(exhausted.cancel(now + 1000), false);
  assert.equal(exhausted.view().focusUsedSeconds, 14400);
  assert.equal(exhausted.view().focusLocked, true);
  const rollover = new Timer(undefined, now), end = rollover.view().nextResetMs;
  const credits = [];
  rollover.onCredit = event => credits.push(event.seconds);
  rollover.start(end - 1000); rollover.tick(end + 1000, 2000);
  assert.equal(rollover.cancel(end + 1000), false);
  assert.equal(credits.reduce((sum, seconds) => sum + seconds, 0), 1);
  assert.equal(rollover.view().focusUsedSeconds, 0);
});

check('many fractional ticks at the inclusive boundary restore only this run', () => {
  const timer = new Timer(state({ focusUsedSeconds: 10000 }), now);
  timer.start(now);
  for (let i = 1; i <= 300; i++) timer.tick(now + i * 100, 100);
  assert.equal(timer.cancel(now + 30000), true);
  assert(Math.abs(timer.view().focusUsedSeconds - 10000) < 1e-9);
});

console.log(`Passed ${groups} countdown core groups.`);
