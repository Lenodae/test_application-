const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

// Run the same calendar invariants on both sides of DST and in the user's
// timezone. Arithmetic on elapsed milliseconds would miss or repeat dates.
if (!process.argv.includes('--timezone-case')) {
  for (const zone of ['Asia/Shanghai', 'America/New_York', 'UTC']) {
    const result = spawnSync(process.execPath, [__filename, '--timezone-case'], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
    process.stdout.write(result.stdout); process.stderr.write(result.stderr);
    assert.equal(result.status, 0, `Energy analysis failed in ${zone}`);
  }
  console.log('Passed energy analysis in 3 timezones.');
  process.exit(0);
}

const context = vm.createContext({});
for (const filename of ['daily-checkin.js', 'energy-analysis.js']) {
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview', filename), 'utf8'), context);
}
const { report } = context.AttentionEnergyAnalysis;
const { History, dayKey } = context.AttentionDailyCheckIn;
const date = value => new Date(`${value}T12:00:00`).getTime();
const entry = (day, feeling = 'good', extra = {}) => ({ day, status: 'completed', sleepHours: 7, feeling,
  reminderMinutes: 50, mode: 'auto', atMs: date(day), ...extra });
const saved = entries => ({ version: 1, entries });
const now = date('2026-12-02');
const plain = value => JSON.parse(JSON.stringify(value));
let checks = 0;
function check(name, action) { action(); checks++; console.log('PASS', name); }

check('weeks begin on Monday and cross months without losing days', () => {
  const value = report([], { nowMs: now });
  assert.equal(value.startDay, '2026-11-30'); assert.equal(value.endDay, '2026-12-06');
  assert.equal(value.totalDays, 7); assert.equal(value.elapsedDays, 3); assert.equal(value.upcomingDays, 4);
  assert.equal(value.rows.length, 7); assert.equal(value.rows[0].label, '11/30');
});
check('a month has clipped calendar-week rows, each day exactly once', () => {
  const value = report([], { period: 'month', nowMs: date('2026-12-31') });
  assert.equal(value.startDay, '2026-12-01'); assert.equal(value.endDay, '2026-12-31');
  assert.equal(value.rows[0].startDay, '2026-12-01'); assert.equal(value.rows[0].endDay, '2026-12-06');
  assert.equal(value.rows.at(-1).endDay, '2026-12-31');
  assert.equal(value.rows.reduce((sum, row) => sum + row.totalDays, 0), 31);
});
check('leap February and year rollover use calendar boundaries', () => {
  const leap = report([], { period: 'month', nowMs: date('2024-02-29') });
  assert.equal(leap.totalDays, 29); assert.equal(leap.endDay, '2024-02-29');
  const previous = report([], { period: 'month', offset: -1, nowMs: date('2027-01-03') });
  assert.equal(previous.startDay, '2026-12-01'); assert.equal(previous.endDay, '2026-12-31');
  const week = report([], { nowMs: date('2027-01-03') });
  assert.equal(week.startDay, '2026-12-28'); assert.equal(week.endDay, '2027-01-03');
});
check('spring and fall DST weeks still contain seven unique local dates', () => {
  for (const day of ['2026-03-08', '2026-11-01']) {
    const value = report([], { nowMs: date(day) });
    assert.equal(value.rows.length, 7); assert.equal(value.elapsedDays, 7);
    assert.equal(new Set(value.rows.map(row => row.startDay)).size, 7);
    assert.equal(value.rows.at(-1).startDay, day);
  }
});
check('one unusually high day does not dominate the weekly median', () => {
  const rows = Array.from({ length: 7 }, (_, i) => entry(`2026-11-${23 + i}`, i === 0 ? 'energized' : 'tired'));
  const value = report(rows, { offset: -1, nowMs: now });
  assert.equal(value.medianLabel, '有点累'); assert.equal(value.completedDays, 7); assert.equal(value.status, 'ready');
  assert.equal(value.distribution.find(row => row.feeling === 'energized').days, 1);
});
check('even medians preserve two ordered feelings instead of inventing a score', () => {
  const rows = [entry('2026-11-23', 'tired'), entry('2026-11-24', 'tired'), entry('2026-11-25', 'good'), entry('2026-11-26', 'good')];
  assert.equal(report(rows, { offset: -1, nowMs: now }).medianLabel, '有点累～还不错');
});
check('duplicate-day edits give that date one vote and keep the latest save', () => {
  const rows = [entry('2026-11-30', 'tired'), entry('2026-12-01', 'tired'), entry('2026-12-02', 'tired', { atMs: now - 2000 })];
  for (let i = 0; i < 50; i++) rows.push(entry('2026-12-02', 'energized', { atMs: now - 1000 + i }));
  const value = report(rows, { nowMs: now });
  assert.equal(value.completedDays, 3); assert.equal(value.medianLabel, '有点累');
});
check('missing and skipped days never become zero-energy observations', () => {
  const value = report([entry('2026-11-30', 'good'), entry('2026-12-01', null, { status: 'skipped' })], { nowMs: now });
  assert.equal(value.completedDays, 1); assert.equal(value.skippedDays, 1); assert.equal(value.missingDays, 1);
  assert.equal(value.upcomingDays, 4); assert.equal(value.medianLabel, null);
  assert.equal(value.rows[0].medianLabel, null); assert.equal(value.rows[0].feelingLabel, '还不错');
  assert.equal(value.rows[0].status, 'insufficient'); assert.equal(value.rows[1].dayStatus, 'skipped');
  assert.equal(value.rows[2].dayStatus, 'missing'); assert.equal(value.rows[3].dayStatus, 'upcoming');
});
check('a latest skipped edit replaces an older completed entry', () => {
  const value = report([entry('2026-12-01'), entry('2026-12-01', null, { status: 'skipped', atMs: date('2026-12-01') + 1000 })], { nowMs: now });
  assert.equal(value.completedDays, 0); assert.equal(value.skippedDays, 1);
});
check('monthly daily details and four state totals use the same effective entry per date', () => {
  const rows = [
    entry('2026-12-01', 'tired'),
    entry('2026-12-01', 'good', { atMs: date('2026-12-01') + 1000 }),
    entry('2026-12-02', null, { status: 'skipped' })
  ];
  const view = report(rows, { period:'month', dailyDetails:true, nowMs:date('2026-12-31') });
  assert.equal(view.rows.length, 31);
  assert.deepEqual(plain(view.distribution.map(item => item.days)), [0, 1, 0, 0]);
  assert.deepEqual(plain(view.rows.slice(0, 3).map(day => day.dayStatus)), ['completed', 'skipped', 'missing']);
  const full = view.rows.map(day => entry(day.startDay, 'energized'));
  const allDays = report(full, { period:'month', dailyDetails:true, nowMs:date('2026-12-31') });
  assert.deepEqual(plain(allDays.distribution.map(item => item.days)), [31, 0, 0, 0]);
});
check('weekly and monthly summaries enforce explicit sample thresholds', () => {
  const days = Array.from({ length: 7 }, (_, i) => entry(`2026-12-${String(i + 1).padStart(2, '0')}`));
  assert.equal(report(days.slice(0, 2), { nowMs: date('2026-12-06') }).status, 'insufficient');
  assert.equal(report(days.slice(0, 3), { nowMs: date('2026-12-06') }).status, 'ready');
  const small = report(days.slice(0, 6), { period: 'month', nowMs: date('2026-12-07') });
  assert.equal(small.status, 'insufficient'); assert.equal(small.medianLabel, null); assert.equal(small.minimumDays, 7);
  assert.equal(report(days, { period: 'month', nowMs: date('2026-12-07') }).status, 'ready');
});
check('future dates and future timestamps on today are not evidence', () => {
  const value = report([entry('2026-12-03'), entry('2026-12-02', 'good', { atMs: now + 1 }), entry('2026-12-01')], { nowMs: now });
  assert.equal(value.completedDays, 1); assert.equal(value.rows[3].dayStatus, 'upcoming');
});
check('bad dates and malformed imported data cannot enter the report', () => {
  const rows = [null, entry('2026-02-30'), entry('2026-12-01', 'unknown'), entry('2026-12-01', 'good', { atMs: NaN }), entry('2026-12-01', 'good', { atMs: -1 })];
  assert.equal(report(rows, { nowMs: now }).completedDays, 0);
  assert.equal(report(null, { nowMs: now }).completedDays, 0);
  for (const options of [{ period: 'day' }, { offset: 1 }, { offset: 0.5 }, { nowMs: NaN }, { nowMs: -1 }]) assert.throws(() => report([], options));
});
check('navigation is bounded and exposes partial retention separately', () => {
  const current = report([], { period: 'month', nowMs: now });
  assert.equal(current.canNext, false); assert.equal(current.canPrevious, true);
  const earliest = report([], { period: 'month', offset: -1000000, nowMs: now });
  assert.equal(earliest.canPrevious, false); assert.equal(earliest.canNext, true);
  assert.ok(earliest.unavailableDays > 0);
  assert.equal(earliest.unavailableDays + earliest.missingDays, earliest.totalDays);
  assert.ok(earliest.startDay < earliest.retentionStartDay);
  assert.equal(earliest.retentionPartial, true);
});
check('report is read-only and detached from saved entries', () => {
  const rows = [entry('2026-12-01')]; const before = JSON.stringify(rows);
  const value = report(rows, { nowMs: now }); value.rows[1].feeling = 'energized'; value.distribution[0].days = 999;
  assert.equal(JSON.stringify(rows), before);
});
check('180-day retention includes the oldest day and excludes the day before it', () => {
  const oldest = new Date(now); oldest.setDate(oldest.getDate() - 179);
  const expired = new Date(oldest); expired.setDate(expired.getDate() - 1);
  const history = new History(saved([entry(dayKey(oldest.getTime())), entry(dayKey(expired.getTime())), entry('2026-12-02')]), now);
  assert.equal(history.serialize(now).entries.length, 2);
  assert.equal(history.serialize(now).entries[0].day, dayKey(oldest.getTime()));
  assert.equal(context.AttentionDailyCheckIn.RETENTION_DAYS, 180);
});
check('version-one existing history migrates without fabricating old dates', () => {
  const rows = [entry('2026-11-29'), entry('2026-12-01', null, { status: 'skipped', sleepHours: null })];
  const history = new History(saved(rows), now);
  assert.deepEqual(plain(history.serialize(now)), saved(rows.map(row => ({ ...row, beverage: null,
    feelingAtMs: row.status === 'completed' ? row.atMs : null }))));
  assert.equal(history.today(now), null);
});
check('daily history keeps more than 30 days and remains bounded at 180', () => {
  const history = new History(undefined, now);
  for (let i = 200; i >= 0; i--) {
    const at = new Date(now); at.setDate(at.getDate() - i);
    history.record({ sleepHours: 7, feeling: 'good' }, at.getTime());
  }
  assert.equal(history.serialize(now).entries.length, 180);
  const restored = new History(history.serialize(now), now);
  assert.equal(restored.serialize(now).entries.length, 180);
  assert.equal(restored.today(now).feeling, 'good');
});
check('daily history validates real dates and replaces rather than repeats a day', () => {
  const history = new History(saved([entry('2026-02-30'), entry('2026-12-01')]), now);
  assert.equal(history.serialize(now).entries.length, 1);
  history.record({ sleepHours: 5.5, feeling: 'tired' }, now);
  history.record({ sleepHours: 8, feeling: 'energized' }, now + 1);
  assert.equal(history.serialize(now + 1).entries.length, 2);
  assert.equal(history.today(now + 1).reminderMinutes, 50);
});
check('rollback preserves a saved future-looking entry but analysis hides it', () => {
  const history = new History(saved([entry('2026-12-03')]), now);
  assert.equal(history.serialize(now).entries.length, 1);
  assert.equal(report(history.serialize(now).entries, { nowMs: now }).completedDays, 0);
  assert.equal(report(history.serialize(date('2026-12-03')).entries, { nowMs: date('2026-12-03') }).completedDays, 1);
});
check('monthly median uses days rather than giving sparse weeks equal votes', () => {
  const rows = Array.from({ length: 20 }, (_, i) => entry(`2026-11-${String(i + 2).padStart(2, '0')}`, 'tired'));
  rows.push(entry('2026-11-01', 'energized'), entry('2026-11-30', 'energized'));
  const value = report(rows, { period: 'month', offset: -1, nowMs: now });
  assert.equal(value.completedDays, 22); assert.equal(value.medianLabel, '有点累');
  assert.equal(value.rows[0].status, 'insufficient');
});

check('sleep medians include zero and keep sparse or malformed samples explicit', () => {
  const rows = [entry('2026-11-30', 'tired', { sleepHours: 0 }), entry('2026-12-01', 'good', { sleepHours: 0 }), entry('2026-12-02', 'good', { sleepHours: 8 })];
  const value = report(rows, { nowMs: now });
  assert.equal(value.medianSleepHours, 0); assert.equal(value.rows[0].sleepHours, 0);
  assert.equal(report(rows.slice(0, 2), { nowMs: now }).medianSleepHours, null);
  rows[0].sleepHours = -1;
  const malformed = report(rows, { nowMs: now });
  assert.equal(malformed.medianSleepHours, null); assert.equal(malformed.rows[0].sleepHours, null);
});

console.log(`Passed ${checks} energy analysis cases (${process.env.TZ}).`);
