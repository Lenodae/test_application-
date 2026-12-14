const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview/work-rest.js'), 'utf8'), context);
const { Tracker } = context.AttentionWorkRest;
const now = new Date('2026-11-30T12:00:00+08:00').getTime();
let checks = 0;
const check = (name, action) => { action(); checks++; console.log('PASS', name); };

check('each cadence reminds at actual credited work boundary', () => {
  for (const minutes of [25, 40, 50]) {
    const t = new Tracker(undefined, now);
    t.setReminderMinutes(minutes, now);
    assert.equal(t.tick(now, minutes * 60 - 1).due, false);
    assert.equal(t.tick(now + 1000, 1).due, true);
    assert.equal(t.view(now + 1000).reminderMinutes, minutes);
    assert.equal(t.view(now + 1000).continuousSeconds, minutes * 60);
  }
});
check('changing cadence preserves cumulative work and does not grant rest', () => {
  const t = new Tracker(undefined, now); t.tick(now, 1800);
  assert.equal(t.setReminderMinutes(25, now).due, true);
  assert.equal(t.setReminderMinutes(40, now).due, false);
  assert.equal(t.view(now).continuousSeconds, 1800);
  assert.equal(t.view(now).resting, false);
});
check('explicit snooze survives increasing and decreasing cadence plus reload', () => {
  const t = new Tracker(undefined, now); t.setReminderMinutes(25, now); t.tick(now, 1500); t.snooze(now);
  assert.equal(t.view(now).nextReminderSeconds, 2100);
  t.setReminderMinutes(50, now);
  assert.equal(t.view(now).nextReminderSeconds, 2100);
  const restored = new Tracker(t.serialize(), now + 3600000);
  assert.equal(restored.view(now + 3600000).nextReminderSeconds, 2100);
  assert.equal(restored.view(now + 3600000).continuousSeconds, 1500);
  restored.setReminderMinutes(40, now + 3600000);
  assert.equal(restored.tick(now + 3600001, 599).due, false);
  assert.equal(restored.tick(now + 3600002, 1).due, true);
});
check('completed rest resets snooze and adopts the current base interval', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3000); t.snooze(now); t.setReminderMinutes(25, now);
  t.startRest(now); t.setReminderMinutes(40, now + 120000);
  assert.equal(t.view(now + 120000).restSeconds, 120);
  assert.equal(t.view(now + 120000).nextReminderSeconds, 3600);
  assert.equal(t.view(now + 300000).continuousSeconds, 0);
  assert.equal(t.view(now + 300000).nextReminderSeconds, 2400);
  assert.equal(t.view(now + 300000).resting, true);
  assert.equal(t.serialize().snoozed, false);
});
check('short rest and repeated cadence application preserve deferred reminder', () => {
  const t = new Tracker(undefined, now); t.setReminderMinutes(25, now); t.tick(now, 1600); t.snooze(now);
  t.startRest(now); t.setReminderMinutes(25, now + 299000); t.startWork(now + 299000);
  assert.equal(t.view(now + 299000).continuousSeconds, 1600);
  assert.equal(t.view(now + 299000).nextReminderSeconds, 2200);
});
check('legacy snooze persists when todays rhythm changes', () => {
  const t = new Tracker({ version: 1, continuousSeconds: 3100, nextReminderSeconds: 3700 }, now);
  t.setReminderMinutes(25, now);
  assert.equal(t.view(now).nextReminderSeconds, 3700);
  assert.equal(t.view(now).reminderMinutes, 25);
  const fresh = new Tracker({ version: 1, continuousSeconds: 1200, nextReminderSeconds: 3000 }, now);
  fresh.setReminderMinutes(25, now);
  assert.equal(fresh.view(now).nextReminderSeconds, 1500);
});
check('invalid cadence cannot change a tracker or leak into a restored one', () => {
  const t = new Tracker(undefined, now); t.tick(now, 600);
  const original = JSON.stringify(t.serialize());
  for (const invalid of [0, 10, 30, 60, 100, NaN, Infinity, null, '25']) assert.throws(() => t.setReminderMinutes(invalid, now));
  assert.equal(JSON.stringify(t.serialize()), original);
  assert.equal(new Tracker({version:1, reminderMinutes: NaN}, now).view(now).reminderMinutes, 50);
});
console.log(`Passed ${checks} adaptive cadence cases.`);
