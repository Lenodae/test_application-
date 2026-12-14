// Intake categories describe the time of one daily observation, not the whole day.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

if (!process.argv.includes('--timezone-case')) {
  for (const zone of ['Asia/Shanghai', 'America/New_York', 'UTC']) {
    const result = spawnSync(process.execPath, [__filename, '--timezone-case'], {
      env: { ...process.env, TZ: zone }, encoding: 'utf8'
    });
    process.stdout.write(result.stdout); process.stderr.write(result.stderr);
    assert.equal(result.status, 0, `Drink models failed in ${zone}`);
  }
  console.log('Passed drink models in 3 timezones.');
  process.exit(0);
}

const context = vm.createContext({});
for (const name of ['daily-checkin.js', 'energy-analysis.js']) {
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview', name), 'utf8'), context);
}
const { History, dayKey } = context.AttentionDailyCheckIn;
const { report } = context.AttentionEnergyAnalysis;
const at = (day, time = '12:00:00') => new Date(`${day}T${time}`).getTime();
const now = at('2026-12-31');
const plain = value => JSON.parse(JSON.stringify(value));
const entry = (day, beverage, extra = {}) => ({ day, status: 'completed', sleepHours: 7, feeling: 'good',
  reminderMinutes: 50, mode: 'auto', atMs: at(day), ...(beverage === undefined ? {} : { beverage }), ...extra });
const history = entries => new History({ version: 1, entries }, now);
const group = (value, key) => value.beverageGroups.find(item => item.key === key);
let checks = 0;
const check = (label, fn) => { fn(); checks++; console.log('PASS', label); };

check('legacy entries preserve all original answers while intake remains unknown', () => {
  const old = entry('2026-12-31', undefined, { sleepHours: 5.5, feeling: 'tired', reminderMinutes: 40, mode: 'custom' });
  const restored = history([old]).today(now);
  assert.deepEqual(plain(restored), { ...old, beverage: null, feelingAtMs: old.atMs });
  assert.equal(group(report([restored], { period: 'month', nowMs: now }), 'unknown').days, 1);
  assert.equal(group(report([restored], { period: 'month', nowMs: now }), 'none').days, 0);
});

check('explicit none and every supported drink round-trip without changing the cadence', () => {
  for (const beverage of [null, 'none', 'coffee', 'redbull', 'both']) {
    const model = history([]);
    const saved = model.record({ sleepHours: 6.5, feeling: 'good', beverage }, now);
    assert.equal(saved.beverage, beverage); assert.equal(saved.feelingAtMs, now);
    assert.equal(saved.reminderMinutes, 40); assert.equal(saved.mode, 'auto');
    assert.deepEqual(plain(history(model.serialize(now).entries).today(now)), plain(saved));
  }
});

check('omission is optional and clearing a drink returns it to unknown', () => {
  const model = history([]);
  assert.equal(model.record({ sleepHours: 8, feeling: 'good' }, now).beverage, null);
  model.record({ sleepHours: 8, feeling: 'good', beverage: 'coffee' }, now + 1);
  const cleared = model.record({ sleepHours: 8, feeling: 'good', beverage: null }, now + 2);
  assert.equal(cleared.beverage, null); assert.equal(cleared.feelingAtMs, now);
});

check('malformed imported intake becomes unknown, invalid new answers leave history unchanged', () => {
  for (const invalid of ['unknown', 'tea', '', 0, false, [], ['coffee'], {}, { toString: () => 'coffee' }]) {
    const restored = history([entry('2026-12-31', invalid)]);
    assert.equal(restored.today(now).beverage, null);
    const before = JSON.stringify(restored.serialize(now));
    assert.throws(() => restored.record({ sleepHours: 8, feeling: 'good', beverage: invalid }, now + 1));
    assert.equal(JSON.stringify(restored.serialize(now)), before);
  }
});

check('afternoon corrections keep the original observation time across persistence', () => {
  const morning = at('2026-12-31', '08:00:00'), afternoon = at('2026-12-31', '16:00:00');
  const model = history([]);
  model.record({ sleepHours: 8, feeling: 'good', beverage: 'none' }, morning);
  const corrected = model.record({ sleepHours: 7.5, feeling: 'tired', beverage: 'coffee' }, afternoon);
  assert.equal(corrected.feelingAtMs, morning); assert.equal(corrected.atMs, afternoon);
  assert.equal(model.serialize(afternoon).entries.length, 1);
  const restored = new History(model.serialize(afternoon), afternoon);
  assert.equal(restored.today(afternoon).feelingAtMs, morning);
  const later = restored.record({ sleepHours: 7.5, feeling: 'tired', beverage: 'both' }, afternoon + 1);
  assert.equal(later.feelingAtMs, morning);
});

check('legacy correction preserves its only known saved observation time', () => {
  const old = entry('2026-12-31', undefined, { atMs: at('2026-12-31', '08:00:00') });
  const corrected = history([old]).record({ sleepHours: 7, feeling: 'good', beverage: 'redbull' }, now);
  assert.equal(corrected.feelingAtMs, old.atMs); assert.equal(corrected.atMs, now);
});

check('skip clears intake and observation time; completing after skip creates a fresh observation', () => {
  const model = history([]);
  model.record({ sleepHours: 8, feeling: 'good', beverage: 'both' }, now);
  const skipped = model.record({ skip: true }, now + 1);
  assert.equal(skipped.beverage, null); assert.equal(skipped.feelingAtMs, null);
  const restored = new History(model.serialize(now + 1), now + 1);
  assert.equal(restored.today(now + 1).beverage, null);
  const fresh = restored.record({ sleepHours: 8, feeling: 'good', beverage: 'redbull' }, now + 2);
  assert.equal(fresh.feelingAtMs, now + 2);
});

check('invalid imported observation timestamps fall back and rollback does not erase a confirmed time', () => {
  for (const invalid of [null, NaN, Infinity, -1, '100', 8640000000000000]) {
    const old = entry('2026-12-31', 'coffee', { feelingAtMs: invalid });
    assert.equal(history([old]).today(now).feelingAtMs, old.atMs);
  }
  const model = history([entry('2026-12-31', 'coffee', { feelingAtMs: now + 1000, atMs: now + 1000 })]);
  const corrected = model.record({ sleepHours: 7, feeling: 'good', beverage: 'coffee' }, now);
  assert.equal(corrected.feelingAtMs, now + 1000); assert.equal(corrected.atMs, now);
  assert.equal(history(model.serialize(now).entries).today(now).feelingAtMs, now + 1000);
  assert.equal(report(model.serialize(now).entries, { nowMs: now }).completedDays, 0);
  assert.equal(report(model.serialize(now).entries, { nowMs: now + 1000 }).completedDays, 1);
});

check('a new local date gets its own drink and observation time', () => {
  const beforeMidnight = at('2026-12-30', '23:59:59'), afterMidnight = at('2026-12-31', '00:00:01');
  const model = history([]);
  model.record({ sleepHours: 8, feeling: 'good', beverage: 'coffee' }, beforeMidnight);
  const next = model.record({ sleepHours: 8, feeling: 'good' }, afterMidnight);
  assert.equal(next.beverage, null); assert.equal(next.feelingAtMs, afterMidnight);
  assert.equal(model.serialize(afterMidnight).entries.length, 2);
  assert.equal(model.serialize(afterMidnight).entries[0].beverage, 'coffee');
});

check('each completed date belongs to one group and both drinks never count twice', () => {
  const rows = ['none', 'coffee', 'redbull', 'both', null, undefined, 'invalid'].map((beverage, i) =>
    entry(`2026-12-${String(i + 1).padStart(2, '0')}`, beverage));
  const value = report(rows, { period: 'month', nowMs: now });
  assert.deepEqual(plain(value.beverageGroups.map(row => [row.key, row.days])),
    [['none', 1], ['coffee', 1], ['redbull', 1], ['both', 1], ['unknown', 3]]);
  assert.equal(value.beverageGroups.reduce((sum, row) => sum + row.days, 0), value.completedDays);
  for (const item of value.beverageGroups) assert.equal(item.distribution.reduce((sum, row) => sum + row.days, 0), item.days);
});

check('daily edits move one observation between groups and skip removes it from all groups', () => {
  const rows = [entry('2026-12-31', 'coffee', { atMs: now - 2 }), entry('2026-12-31', 'both', { atMs: now - 1 })];
  let value = report(rows, { period: 'month', nowMs: now });
  assert.equal(value.completedDays, 1); assert.equal(group(value, 'coffee').days, 0); assert.equal(group(value, 'both').days, 1);
  rows.push(entry('2026-12-31', 'redbull', { status: 'skipped', atMs: now }));
  value = report(rows, { period: 'month', nowMs: now });
  assert.equal(value.skippedDays, 1); assert.equal(value.beverageGroups.reduce((sum, item) => sum + item.days, 0), 0);
});

check('weekly samples use a separate threshold per group even when the overall sample is ready', () => {
  const rows = [entry('2026-12-28', 'coffee'), entry('2026-12-29', 'coffee'), entry('2026-12-30', 'redbull')];
  let value = report(rows, { nowMs: now });
  assert.equal(value.status, 'ready'); assert.equal(group(value, 'coffee').status, 'insufficient');
  assert.equal(group(value, 'coffee').medianLabel, null); assert.equal(group(value, 'coffee').minimumDays, 3);
  rows.push(entry('2026-12-31', 'coffee', { feeling: 'tired' }));
  value = report(rows, { nowMs: now });
  assert.equal(group(value, 'coffee').status, 'ready'); assert.equal(group(value, 'coffee').medianLabel, '还不错');
  assert.equal(group(value, 'redbull').medianLabel, null);
});

check('monthly groups enforce seven days and preserve ordered medians and zero-hour sleep', () => {
  const rows = Array.from({ length: 7 }, (_, i) => entry(`2026-12-${String(i + 1).padStart(2, '0')}`, 'coffee',
    { feeling: i < 4 ? 'tired' : 'good', sleepHours: i < 4 ? 0 : 8 }));
  const sparse = report(rows.slice(0, 6), { period: 'month', nowMs: now });
  assert.equal(group(sparse, 'coffee').medianLabel, null); assert.equal(group(sparse, 'coffee').minimumDays, 7);
  const full = report(rows, { period: 'month', nowMs: now });
  assert.equal(group(full, 'coffee').medianLabel, '有点累'); assert.equal(group(full, 'coffee').medianSleepHours, 0);
  assert.equal(group(full, 'none').status, 'insufficient');
});

check('weekly detail distinguishes none, unknown and non-observations', () => {
  const rows = [entry('2026-12-28', 'none'), entry('2026-12-29'), entry('2026-12-30', 'coffee', { status: 'skipped' })];
  const value = report(rows, { nowMs: now });
  assert.equal(value.rows[0].beverage, 'none'); assert.equal(value.rows[0].beverageLabel, '都没喝');
  assert.equal(value.rows[1].beverage, null); assert.equal(value.rows[1].beverageLabel, '未记录饮料');
  for (const row of value.rows.slice(2)) assert.equal(row.beverageLabel, null);
});

check('future timestamps, skipped and out-of-period observations stay out of groups', () => {
  const rows = [entry('2026-12-31', 'coffee', { atMs: now + 1 }), entry('2026-12-30', 'coffee', { status: 'skipped' }),
    entry('2026-11-30', 'coffee'), entry('2027-01-01', 'coffee')];
  const value = report(rows, { period: 'month', nowMs: now });
  assert.equal(value.beverageGroups.reduce((sum, item) => sum + item.days, 0), 0);
});

check('grouping leaves input untouched and returned summaries detached', () => {
  const rows = [entry('2026-12-31', 'both')]; const before = JSON.stringify(rows);
  const value = report(rows, { nowMs: now });
  group(value, 'both').days = 99; group(value, 'both').distribution[0].days = 99;
  value.rows.find(row => row.startDay === dayKey(now)).beverage = 'none';
  assert.equal(JSON.stringify(rows), before);
  assert.equal(group(report(rows, { nowMs: now }), 'both').days, 1);
});

console.log(`Passed ${checks} drink model cases (${process.env.TZ}).`);
