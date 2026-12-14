const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview/work-rest.js'), 'utf8'), context);
const {Tracker, REMINDER_SECONDS, SNOOZE_SECONDS, REST_SECONDS} = context.AttentionWorkRest;
const now = new Date(2026, 10, 26, 12).getTime();
const plain = value => JSON.parse(JSON.stringify(value));
let checks = 0;
function check(name, action) { action(); checks++; console.log('PASS', name); }

check('fresh state does not invent work and uses product defaults', () => {
  assert.equal(REMINDER_SECONDS, 3000); assert.equal(SNOOZE_SECONDS, 600); assert.equal(REST_SECONDS, 300);
  assert.deepEqual(plain(new Tracker(undefined, now).view(now)), {
    continuousSeconds: 0, resting: false, restSeconds: 0, restComplete: false, due: false, nextReminderSeconds: 3000, reminderMinutes: 50
  });
});
check('the reminder boundary does not interrupt or discard work', () => {
  const t = new Tracker(undefined, now); t.startWork(now);
  assert.equal(t.tick(now + 2999000, 2999).due, false);
  assert.equal(t.tick(now + 3000000, 1).due, true);
  assert.equal(t.tick(now + 3100000, 100).continuousSeconds, 3100);
  assert.equal(t.view(now + 3100000).due, true);
});
check('snooze is another ten minutes of recorded work, not idle time', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3000); t.snooze(now);
  assert.equal(t.view(now).nextReminderSeconds, 3600);
  assert.equal(t.tick(now + 36000000, 0).due, false);
  assert.equal(t.tick(now + 36001000, 599).due, false);
  assert.equal(t.tick(now + 36002000, 1).due, true);
  t.snooze(now + 36002000); assert.equal(t.view(now + 36002000).nextReminderSeconds, 4200);
});
check('snooze cannot silently postpone a reminder before it is due', () => {
  const t = new Tracker(undefined, now); t.tick(now, 1200); t.snooze(now);
  assert.equal(t.view(now).nextReminderSeconds, 3000);
});
check('ordinary pause and a sleep-sized gap neither reset nor add work', () => {
  const t = new Tracker(undefined, now); t.tick(now, 2800);
  t.tick(now + 24 * 3600000, 0); t.startWork(now + 24 * 3600000);
  assert.equal(t.view(now + 24 * 3600000).continuousSeconds, 2800);
  assert.equal(t.tick(now + 24 * 3600000 + 1000, 1).continuousSeconds, 2801);
});
check('a short explicit rest preserves continuous work', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3100); t.startRest(now);
  assert.equal(t.view(now + 299000).restComplete, false);
  assert.equal(t.startWork(now + 299000).continuousSeconds, 3100);
  assert.equal(t.view(now + 299000).due, true);
});
check('five minutes of explicit rest resets once and never starts work', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3100); t.startRest(now);
  assert.equal(t.view(now + 300000).restComplete, true);
  assert.equal(t.view(now + 300000).continuousSeconds, 0);
  assert.equal(t.view(now + 300000).resting, true);
  assert.equal(t.tick(now + 301000, 100).continuousSeconds, 0, 'work credits are ignored during explicit rest');
  t.startWork(now + 301000);
  assert.equal(t.tick(now + 302000, 1).continuousSeconds, 1);
  assert.equal(t.view(now + 302000).nextReminderSeconds, 3000);
});
check('repeated startRest does not erase elapsed rest', () => {
  const t = new Tracker(undefined, now); t.startRest(now); t.startRest(now + 240000);
  assert.equal(t.view(now + 300000).restComplete, true);
});
check('reload preserves recorded work without crediting the closed interval', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3100); t.snooze(now);
  const restored = new Tracker(t.serialize(), now + 3600000);
  assert.equal(restored.view(now + 3600000).continuousSeconds, 3100);
  assert.equal(restored.view(now + 3600000).nextReminderSeconds, 3700);
  assert.equal(restored.view(now + 3600000).resting, false);
});
check('reload counts a previously explicit rest across the closed interval', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3000); t.startRest(now);
  t.view(now + 120000);
  const restored = new Tracker(t.serialize(), now + 300000);
  assert.equal(restored.view(now + 300000).restComplete, true);
  assert.equal(restored.view(now + 300000).continuousSeconds, 0);
  assert.equal(restored.view(now + 300000).resting, true);
});
check('clock rollback grants no extra rest and preserves already observed rest', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3000); t.startRest(now);
  assert.equal(t.view(now + 120000).restSeconds, 120);
  assert.equal(t.view(now - 3600000).restSeconds, 120);
  assert.equal(t.view(now + 120000).restSeconds, 120, 'returning to the previous clock value must not count the same interval twice');
  assert.equal(t.view(now + 299000).restComplete, false);
  assert.equal(t.view(now + 300000).restComplete, true);
  const other = new Tracker({version:1, continuousSeconds:3000, resting:true, restSeconds:120, restLastObservedMs:now + 3600000}, now);
  assert.equal(other.view(now).restSeconds, 120);
  assert.equal(other.view(now + 3600000).restSeconds, 120);
  assert.equal(other.view(now + 3600000 + 180000).restComplete, true);
});
check('malformed persisted and input values stay finite and bounded', () => {
  for (const invalid of [undefined, null, [], 'data', {version:2, continuousSeconds:3000}, {version:1, continuousSeconds:NaN, nextReminderSeconds:Infinity, resting:'yes'}]) {
    const t = new Tracker(invalid, now); assert.equal(t.view(now).continuousSeconds, 0); assert.equal(t.view(now).due, false);
  }
  const t = new Tracker({version:1, continuousSeconds:100, nextReminderSeconds:1e100}, now);
  assert.equal(t.view(now).nextReminderSeconds, 3000);
  for (const invalid of [-1, NaN, Infinity, '100', null, 1e100]) t.tick(now, invalid);
  assert.equal(t.view(now).continuousSeconds, 100);
  for (const invalid of [NaN, Infinity, -1, '100']) assert.throws(() => t.view(invalid));
  const max = new Tracker({version:1, continuousSeconds:1e100}, now);
  assert.equal(max.view(now).continuousSeconds, 604800);
  assert.equal(max.view(now).due, true);
});
check('returned objects cannot change tracker state', () => {
  const t = new Tracker(undefined, now); t.tick(now, 1200);
  const view = t.view(now), saved = t.serialize(); view.continuousSeconds = 99; saved.continuousSeconds = 1;
  assert.equal(t.view(now).continuousSeconds, 1200);
});
check('discarding accidental work removes only credited work and preserves explicit reminder choices', () => {
  const t = new Tracker(undefined, now); t.tick(now, 3000); t.snooze(now);
  t.tick(now + 30000, 30);
  const before = t.serialize();
  t.discardWork(30, now + 30000);
  assert.equal(t.view(now + 30000).continuousSeconds, 3000);
  assert.equal(t.serialize().nextReminderSeconds, before.nextReminderSeconds);
  assert.equal(t.serialize().snoozed, true);
  for (const invalid of [NaN, Infinity, -1, 0]) t.discardWork(invalid, now + 30000);
  assert.equal(t.view(now + 30000).continuousSeconds, 3000);
  const reload = new Tracker(t.serialize(), now + 31000);
  assert.equal(reload.view(now + 31000).continuousSeconds, 3000);
});
console.log(`Passed ${checks} continuous work/rest cases.`);
