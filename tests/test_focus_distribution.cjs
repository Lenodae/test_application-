const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

if (!process.argv.includes('--timezone-case')) {
  for (const zone of ['Asia/Shanghai', 'America/New_York', 'Australia/Lord_Howe', 'Antarctica/Troll', 'Asia/Kathmandu', 'UTC']) {
    const result = spawnSync(process.execPath, [__filename, '--timezone-case'], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
    process.stdout.write(result.stdout); process.stderr.write(result.stderr);
    assert.equal(result.status, 0, `Focus distribution failed in ${zone}`);
  }
  console.log('Passed focus distribution in 6 timezones.');
  process.exit(0);
}

const context = vm.createContext({});
for (const name of ['task-journal.js', 'attention-insights.js', 'focus-distribution.js']) {
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview', name), 'utf8'), context);
}
const { report } = context.AttentionFocusDistribution;
const { Journal } = context.AttentionTaskJournal;
const { Ratings } = context.AttentionInsights;
const at = value => new Date(value).getTime();
const now = at('2026-12-02T18:00:00');
const plain = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);
let serial = 0, checks = 0;
function check(name, action) { action(); checks++; console.log('PASS', name); }
function entry(from, to, extra = {}) {
  const startMs = at(from), endMs = at(to), cycle = new Date(startMs); cycle.setHours(0, 0, 0, 0);
  return { id: `focus-${++serial}`, task: 'Private task text', phase: 'focus', source: 'mac', cycleStartMs: cycle.getTime(),
    startMs, endMs, focusSeconds: (endMs - startMs) / 1000, recoverySeconds: 0, ...extra };
}
function rating(when, state = 'smooth', extra = {}) {
  return { id: `rating-${++serial}`, atMs: at(when), state, continuousSeconds: 60, ...extra };
}

check('empty report has 24 hourly bins, 12 self-rating slots and no inferred peak', () => {
  const value = report([], [], { nowMs: now });
  assert.equal(value.hours.length, 24); assert.equal(value.ratingSlots.length, 12);
  assert.equal(value.totalSeconds, 0); assert.equal(value.recordedDays, 0);
  assert.equal(value.peakHours.length, 0); assert.equal(value.smoothSlots.length, 0);
  assert.equal(value.ratingSlots[0].averageScore, null);
  assert.equal(value.rangeLabel, '近7天'); assert.equal(value.hours.at(-1).label, '23:00–24:00');
});
check('hour crossing uses overlap, retaining exact credited time and source', () => {
  const value = report([entry('2026-12-02T09:45:00', '2026-12-02T11:15:00', { focusSeconds: 1800 })], [], { nowMs: now });
  near(value.hours[9].macSeconds, 300); near(value.hours[10].macSeconds, 1200); near(value.hours[11].macSeconds, 300);
  near(value.totalSeconds, 1800); assert.equal(value.manualSeconds, 0);
  assert.equal(value.recordedDays, 1); assert.equal(value.peakHours[0].hour, 10);
});
check('cross-midnight focus belongs to the corresponding local dates and hours', () => {
  const value = report([entry('2026-12-01T23:45:00', '2026-12-02T00:15:00')], [], { nowMs: now });
  near(value.hours[23].focusSeconds, 900); near(value.hours[0].focusSeconds, 900);
  assert.equal(value.recordedDays, 2); assert.equal(value.hours[0].recordedDays, 1);
  assert.equal(value.peakHours.length, 2);
});
check('today is a local natural day and clips cross-midnight intervals', () => {
  const value = report([entry('2026-12-01T23:45:00', '2026-12-02T00:15:00')], [], { range: 'today', nowMs: now });
  assert.equal(value.startMs, at('2026-12-02T00:00:00')); assert.equal(value.endMs, now);
  assert.equal(value.rangeLabel, '今天'); near(value.totalSeconds, 900); assert.equal(value.hours[23].focusSeconds, 0);
});
check('week and month include today plus 6 or 29 prior natural dates', () => {
  assert.equal(report([], [], { range: 'week', nowMs: now }).startMs, at('2026-11-26T00:00:00'));
  assert.equal(report([], [], { range: 'month', nowMs: now }).startMs, at('2026-11-03T00:00:00'));
  const value = report([entry('2026-11-25T23:30:00', '2026-11-26T00:30:00')], [], { range: 'week', nowMs: now });
  near(value.totalSeconds, 1800); assert.equal(value.recordedDays, 1);
});
check('now clips a tolerated future tail without inventing focus', () => {
  const value = report([entry('2026-12-02T17:59:00', '2026-12-02T18:00:30')], [], { nowMs: now });
  near(value.totalSeconds, 60); assert.equal(value.hours[18].focusSeconds, 0);
  assert.equal(report([entry('2026-12-02T18:00:10', '2026-12-02T18:00:40')], [], { nowMs: now }).totalSeconds, 0);
});
check('manual and automatic focus are separate and recovery is excluded', () => {
  const value = report([entry('2026-12-02T09:00:00', '2026-12-02T09:30:00'),
    entry('2026-12-02T09:30:00', '2026-12-02T10:00:00', { source: 'manual' }),
    entry('2026-12-02T10:00:00', '2026-12-02T10:10:00', { phase: 'recovery', focusSeconds: 0, recoverySeconds: 600 })], [], { nowMs: now });
  near(value.totalSeconds, 3600); near(value.macSeconds, 1800); near(value.manualSeconds, 1800);
  near(value.hours[9].manualSeconds, 1800); assert.equal(value.entryCount, 2);
});
check('zero-width clock-adjusted records retain their credited instant', () => {
  const value = report([entry('2026-12-02T09:00:00', '2026-12-02T09:00:00', { focusSeconds: 60 })], [], { nowMs: now });
  near(value.hours[9].focusSeconds, 60); near(value.totalSeconds, 60); assert.equal(value.entryCount, 1);
});
check('malformed, duplicate, future and expired records do not enter totals', () => {
  const good = entry('2026-12-02T09:00:00', '2026-12-02T09:01:00');
  const rows = [good, good, null, { ...good, id: 'bad', focusSeconds: NaN }, { ...good, id: 'bad2', recoverySeconds: 1 },
    entry('2026-12-03T09:00:00', '2026-12-03T09:01:00'), entry('2026-10-01T09:00:00', '2026-10-01T09:01:00'),
    { ...good, id: 'bad3', startMs: good.endMs + 1 }, { ...good, id: 'bad4', source: 'manual', focusSeconds: 50 }];
  const value = report(rows, [], { nowMs: now }); near(value.totalSeconds, 60); assert.equal(value.entryCount, 1);
  assert.equal(report(null, null, { nowMs: now }).totalSeconds, 0);
  for (const options of [{ range: 'year' }, { range: '__proto__' }, { nowMs: NaN }, { nowMs: -1 }]) assert.throws(() => report([], [], options));
});
check('time totals cannot produce a self-reported smoothness conclusion', () => {
  const value = report([entry('2026-12-02T08:00:00', '2026-12-02T12:00:00')], [], { nowMs: now });
  assert.equal(value.totalSeconds, 14400); assert.equal(value.smoothSlots.length, 0);
  assert.ok(value.ratingSlots.every(slot => slot.status === 'insufficient' && slot.tendency === null));
});
check('self-rating threshold requires both five samples and three distinct dates', () => {
  const twoDays = [rating('2026-12-01T10:00:00'), rating('2026-12-01T11:00:00'),
    rating('2026-12-01T11:30:00'), rating('2026-12-02T10:00:00'), rating('2026-12-02T11:00:00')];
  assert.equal(report([], twoDays, { nowMs: now }).ratingSlots[5].status, 'insufficient');
  const threeDays = [rating('2026-11-30T10:00:00'), rating('2026-12-01T10:00:00'), rating('2026-12-02T10:00:00')];
  assert.equal(report([], threeDays, { nowMs: now }).ratingSlots[5].status, 'insufficient');
  threeDays.push(rating('2026-12-01T11:00:00'), rating('2026-12-02T11:00:00'));
  const value = report([], threeDays, { nowMs: now });
  assert.equal(value.ratingSlots[5].status, 'ready'); assert.equal(value.smoothSlots.length, 1);
  assert.equal(value.smoothSlots[0].label, '10:00–12:00');
  assert.equal(report([], threeDays, { range: 'today', nowMs: now }).smoothSlots.length, 0);
});
check('self-ratings use equal date weights rather than repeat-click weights', () => {
  const rows = [rating('2026-11-30T10:00:00', 'strained'), rating('2026-12-01T10:00:00', 'strained')];
  for (let i = 0; i < 100; i++) rows.push(rating('2026-12-02T10:00:00'));
  const value = report([], rows, { nowMs: now }).ratingSlots[5];
  near(value.averageScore, 2 / 3); assert.equal(value.tendency, 'normal'); assert.equal(value.dayCount, 3);
  assert.equal(value.sampleCount, 102); assert.equal(value.counts.smooth, 100);
});
check('two-hour self-rating results agree with existing AttentionInsights model', () => {
  const rows = [rating('2026-11-30T10:00:00'), rating('2026-11-30T11:00:00', 'normal'),
    rating('2026-12-01T10:00:00'), rating('2026-12-02T10:00:00'), rating('2026-12-02T11:00:00')];
  const value = report([], rows, { range: 'month', nowMs: now }).ratingSlots[5];
  const existing = new Ratings({ version: 1, ratings: rows }, at('2026-12-02T11:59:00')).predict(at('2026-12-02T11:59:00'));
  assert.equal(value.status, existing.status === 'estimated' ? 'ready' : 'insufficient'); assert.equal(value.tendency, existing.tendency);
  near(value.averageScore, existing.averageScore); assert.equal(value.dayCount, existing.dayCount);
});
check('bad, duplicated, future and out-of-range self-ratings are excluded', () => {
  const good = rating('2026-12-01T10:00:00');
  const rows = [good, good, null, rating('2026-12-03T10:00:00'), rating('2026-11-25T10:00:00'),
    rating('2026-12-01T10:00:00', 'unknown'), rating('2026-12-01T10:00:00', 'smooth', { continuousSeconds: -1 })];
  const value = report([], rows, { nowMs: now }); assert.equal(value.ratingSampleCount, 1); assert.equal(value.ratingDayCount, 1);
});
check('report respects existing 500-entry caps and does not leak task text', () => {
  const records = Array.from({ length: 510 }, (_, i) => entry('2026-12-02T09:00:00', '2026-12-02T09:01:00', { id: `cap-${i}` }));
  const ratings = Array.from({ length: 510 }, (_, i) => rating('2026-12-02T10:00:00', 'smooth', { id: `rating-cap-${i}` }));
  const value = report(records, ratings, { nowMs: now });
  assert.equal(value.entryCount, 500); assert.equal(value.ratingSampleCount, 500);
  assert.equal(JSON.stringify(value).includes('Private task text'), false);
});
check('report leaves input data unchanged and returns detached aggregate objects', () => {
  const records = [entry('2026-12-02T09:00:00', '2026-12-02T09:01:00')], ratings = [rating('2026-12-01T10:00:00')];
  const before = JSON.stringify({ records, ratings }); const value = report(records, ratings, { nowMs: now });
  value.hours[9].focusSeconds = 999; value.ratingSlots[5].counts.smooth = 999;
  assert.equal(JSON.stringify({ records, ratings }), before); assert.equal(value.peakHours[0].focusSeconds, 60);
});
check('real Journal split intervals conserve the journal range total', () => {
  const journal = new Journal(undefined, at('2026-12-02T00:00:00'));
  journal.credit({ phase: 'focus', cycleStartMs: at('2026-12-02T00:00:00'), startMs: at('2026-12-02T09:59:40'), endMs: at('2026-12-02T10:00:10'), seconds: 25, task: 'Private task text' });
  journal.stop(); journal.addManual({ task: 'Manual', phase: 'focus', cycleStartMs: at('2026-12-02T00:00:00'), startMs: at('2026-12-02T11:45:00'), endMs: at('2026-12-02T12:15:00') }, now);
  const value = report(journal.serialize().entries, [], { nowMs: now });
  const existing = journal.records({ range: 'week', nowMs: now }).reduce((sum, row) => sum + row.focusSeconds, 0);
  near(value.totalSeconds, existing); near(value.hours[9].focusSeconds, 25 * 2 / 3); near(value.hours[10].focusSeconds, 25 / 3);
});
check('spring and fall transition intervals preserve elapsed seconds', () => {
  for (const day of ['2026-03-08', '2026-11-01', '2026-04-05', '2026-10-04']) {
    const row = entry(`${day}T00:30:00`, `${day}T03:30:00`);
    const value = report([row], [], { range: 'today', nowMs: at(`${day}T12:00:00`) });
    near(value.totalSeconds, row.focusSeconds);
    near(value.hours.reduce((sum, hour) => sum + hour.focusSeconds, 0), row.focusSeconds);
    if (process.env.TZ === 'America/New_York' && day === '2026-03-08') {
      near(value.hours[1].focusSeconds, 3600); near(value.hours[2].focusSeconds, 0); near(value.totalSeconds, 7200);
    }
    if (process.env.TZ === 'America/New_York' && day === '2026-11-01') {
      near(value.hours[1].focusSeconds, 7200); near(value.totalSeconds, 14400);
    }
    if (process.env.TZ === 'Australia/Lord_Howe' && day === '2026-04-05') near(value.hours[1].focusSeconds, 5400);
    if (process.env.TZ === 'Australia/Lord_Howe' && day === '2026-10-04') near(value.hours[2].focusSeconds, 1800);
  }
});
check('repeated-hour starts and fractional UTC offsets split at local hours', () => {
  if (process.env.TZ === 'America/New_York') {
    const value = report([entry('2026-11-01T01:30:00-05:00', '2026-11-01T02:30:00-05:00')], [], { range: 'today', nowMs: at('2026-11-01T12:00:00') });
    near(value.hours[1].focusSeconds, 1800); near(value.hours[2].focusSeconds, 1800);
  }
  const value = report([entry('2026-12-02T12:45:00', '2026-12-02T14:15:00')], [], { nowMs: now });
  near(value.hours[12].focusSeconds, 900); near(value.hours[13].focusSeconds, 3600); near(value.hours[14].focusSeconds, 900);
});
if (process.env.TZ === 'Antarctica/Troll') check('two-hour DST rollback counts each repeated local hour correctly', () => {
  const time = at('2026-10-25T12:00:00+00:00');
  const value = report([entry('2026-10-25T01:00:00+02:00', '2026-10-25T03:00:00+00:00')], [], { range: 'today', nowMs: time });
  near(value.totalSeconds, 14400); near(value.hours[1].focusSeconds, 7200); near(value.hours[2].focusSeconds, 7200);
  const repeatedStart = report([entry('2026-10-25T01:30:00+00:00', '2026-10-25T02:30:00+00:00')], [], { range: 'today', nowMs: time });
  near(repeatedStart.hours[1].focusSeconds, 1800); near(repeatedStart.hours[2].focusSeconds, 1800);
  const forward = report([entry('2026-03-29T00:30:00+00:00', '2026-03-29T04:30:00+02:00')], [], { range: 'today', nowMs: at('2026-03-29T12:00:00+02:00') });
  near(forward.totalSeconds, 7200); near(forward.hours[1].focusSeconds, 0); near(forward.hours[2].focusSeconds, 0);
  near(forward.hours[0].focusSeconds, 1800); near(forward.hours[3].focusSeconds, 3600); near(forward.hours[4].focusSeconds, 1800);
});
check('calendar range stays aligned across DST and year boundaries', () => {
  for (const day of ['2026-03-10', '2026-11-03', '2027-01-03']) {
    const time = at(`${day}T18:00:00`), start = new Date(time); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 6);
    assert.equal(report([], [], { nowMs: time }).startMs, start.getTime());
  }
});
console.log(`Passed ${checks} focus distribution cases (${process.env.TZ}).`);
