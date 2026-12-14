const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

process.env.TZ = 'Asia/Shanghai';
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview/task-journal.js'), 'utf8'), context);
const { Journal, MAX_ENTRIES, RETENTION_MS, MAX_MANUAL_SECONDS } = context.AttentionTaskJournal;
const at = (day, hour = 0, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const now = at(26, 12), cycle = at(26, 4);
const plain = value => JSON.parse(JSON.stringify(value));
const sum = (items, field) => items.reduce((total, item) => total + item[field], 0);
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);
const makeManual = (journal, overrides = {}) => journal.addManual({ task: '手动补记', phase: 'focus', cycleStartMs: cycle, startMs: at(26, 7), endMs: at(26, 7, 30), ...overrides }, now);
// Existing recovery history is loaded, never generated through a current write API.
const historicalRecovery = (id, startMs, endMs) => ({ id, task: '历史用时', phase: 'recovery', source: 'manual',
  cycleStartMs: cycle, startMs, endMs, focusSeconds: 0, recoverySeconds: (endMs - startMs) / 1000 });

const manual = new Journal(undefined, now);
manual.credit({ task: 'Mac 计时', phase: 'focus', cycleStartMs: cycle, startMs: at(26, 10), endMs: at(26, 10, 1), seconds: 60 });
const activeID = manual.activeRecordID();
const entry = makeManual(manual);
assert.equal(entry.source, 'manual');
assert.equal(entry.focusSeconds, 1800);
assert.equal(entry.recoverySeconds, 0);
assert.equal(manual.activeRecordID(), activeID, 'Manual entry does not replace the automatically credited segment');
assert.equal(manual.recent().length, 0, 'Manual entries do not silently add recent input');
manual.credit({ task: 'Mac 计时', phase: 'focus', cycleStartMs: cycle, startMs: at(26, 10, 1), endMs: at(26, 10, 2), seconds: 60 });
assert.equal(manual.activeRecordID(), activeID);
assert.equal(manual.serialize().entries.find(item => item.id === activeID).focusSeconds, 120);
assert.equal(manual.serialize().entries.find(item => item.id === entry.id).focusSeconds, 1800);
entry.task = 'mutated return';
assert.equal(manual.serialize().entries.find(item => item.id === entry.id).task, '手动补记');

const saved = plain(manual.serialize());
const invalid = [
  { task: '  ' }, { task: '字'.repeat(121) }, { phase: 'unknown' },
  { startMs: cycle - 1 }, { endMs: at(26, 6) }, { endMs: now + 1 },
  { startMs: NaN }, { cycleStartMs: Infinity },
  { startMs: at(26, 5), endMs: at(26, 9) },
  { phase: 'recovery', startMs: at(26, 7, 15), endMs: at(26, 8, 15) },
  { startMs: at(26, 7), endMs: at(26, 7, 30) },
  { startMs: at(26, 6, 59), endMs: at(26, 7, 1) },
  { startMs: at(26, 7, 29), endMs: at(26, 7, 31) },
  { startMs: now - RETENTION_MS - 1000, endMs: now - RETENTION_MS, cycleStartMs: 0 }
];
for (const overrides of invalid) {
  assert.throws(() => makeManual(manual, overrides));
  assert.deepEqual(plain(manual.serialize()), saved, 'Rejected input cannot mutate the journal');
}
const adjacent = makeManual(manual, { task: '边界专注', startMs: at(26, 7, 30), endMs: at(26, 8) });
assert.equal(adjacent.focusSeconds, 1800, 'Touching endpoints do not overlap');
const reloaded = new Journal(manual.serialize(), now);
assert.equal(reloaded.serialize().entries.find(item => item.id === adjacent.id).source, 'manual');
assert.equal(reloaded.serialize().entries.find(item => item.id === activeID).source, 'mac');
const legacy = plain(manual.serialize());
for (const item of legacy.entries) delete item.source;
assert(new Journal(legacy, now).serialize().entries.every(item => item.source === 'mac'), 'Legacy records default to Mac timing');
assert.equal(reloaded.remove(adjacent.id).entry.source, 'manual');
assert(!new Journal(reloaded.serialize(), now).serialize().entries.some(item => item.id === adjacent.id), 'Deleted manual entries remain deleted');

// Real manual time is independent of the four-hour focus allowance; old
// recovery entries remain readable with their original source and duration.
const longRecovery = historicalRecovery('legacy-long-recovery', at(26, 9), at(26, 10));
const overBudget = new Journal({ version: 1, entries: [longRecovery] }, now);
const longFocus = overBudget.addManual({ task: '实际专注四个半小时', phase: 'focus', cycleStartMs: cycle,
  startMs: at(26, 4, 30), endMs: at(26, 9) }, now);
assert.equal(longFocus.focusSeconds, 4.5 * 3600);
assert.equal(longRecovery.recoverySeconds, 3600);
assert.equal(longFocus.source, 'manual');
assert.equal(overBudget.activeRecordID(), null, 'Long manual inserts do not start live Mac recording');
const overSaved = plain(overBudget.serialize());
const overReload = new Journal(overSaved, now);
assert.deepEqual(plain(overReload.serialize()), overSaved, 'Long manual focus and recovery survive reload unchanged');
for (const range of ['today', 'week', 'month']) {
  const options = { range, nowMs: now, cycleStartMs: cycle };
  const records = overReload.records(options), buckets = overReload.histogram(options);
  assert.equal(sum(records, 'focusSeconds'), 16200);
  assert.equal(sum(records, 'recoverySeconds'), 3600);
  near(sum(buckets, 'focusSeconds'), 16200);
  near(sum(buckets, 'recoverySeconds'), 3600);
  near(sum(buckets, 'manualSeconds'), 19800);
  near(sum(buckets, 'macSeconds'), 0);
}
const overHours = overReload.histogram({ range: 'today', nowMs: now, cycleStartMs: cycle });
near(overHours[0].focusSeconds, 1800);
for (let index = 1; index <= 4; index++) near(overHours[index].focusSeconds, 3600);
near(overHours[5].recoverySeconds, 3600);
for (const candidate of [
  { phase: 'focus', startMs: at(26, 4, 30), endMs: at(26, 9) },
  { phase: 'focus', startMs: at(26, 8, 30), endMs: at(26, 9, 30) },
  { phase: 'focus', startMs: at(26, 8), endMs: at(26, 11) }
]) {
  assert.throws(() => overReload.addManual({ task: '重复长段', cycleStartMs: cycle, ...candidate }, now), /重叠/);
  assert.deepEqual(plain(overReload.serialize()), overSaved, 'Overlapping long entries never add duplicate time');
}
const deletedLong = overReload.remove(longFocus.id);
near(sum(overReload.histogram({ range: 'today', nowMs: now, cycleStartMs: cycle }), 'manualSeconds'), 3600);
assert.equal(overReload.restoreRemoval(deletedLong), true, 'A failed delete can restore the full long entry');
assert.deepEqual(plain(overReload.serialize()), overSaved);

// A maximum-duration refresh transition is accepted, but neither its size nor
// its cycle origin can be stretched past the defensive 49-hour bound.
const maximumNow = at(26, 12), maximumStart = maximumNow - MAX_MANUAL_SECONDS * 1000;
const maximum = new Journal(undefined, maximumNow);
const maxEntry = maximum.addManual({ task: '最长刷新过渡', phase: 'focus', cycleStartMs: maximumStart,
  startMs: maximumStart, endMs: maximumNow }, maximumNow);
assert.equal(maxEntry.focusSeconds, MAX_MANUAL_SECONDS);
assert.equal(new Journal(maximum.serialize(), maximumNow).serialize().entries[0].focusSeconds, MAX_MANUAL_SECONDS);
const maxOptions = { range: 'today', nowMs: maximumNow, cycleStartMs: maximumStart, cycleEndMs: maximumNow };
assert.equal(maximum.histogram(maxOptions).length, 49);
near(sum(maximum.histogram(maxOptions), 'manualSeconds'), MAX_MANUAL_SECONDS);
for (const value of [
  { cycleStartMs: maximumStart - 1, startMs: maximumStart - 1, endMs: maximumNow },
  { cycleStartMs: maximumStart - 1, startMs: maximumNow - 3600000, endMs: maximumNow },
  { cycleStartMs: cycle, startMs: now - 3600000, endMs: now + 1 },
  { cycleStartMs: cycle, startMs: now, endMs: now },
  { cycleStartMs: cycle, startMs: now, endMs: now - 1 }
]) {
  const fresh = new Journal(undefined, maximumNow);
  assert.throws(() => fresh.addManual({ task: '非法补记', phase: 'focus', ...value }, maximumNow));
  assert.equal(fresh.serialize().entries.length, 0);
}

// Hourly distribution apportions recorded seconds, not the wall-clock interval.
const hours = new Journal({ version: 1, entries: [historicalRecovery('legacy-hour-recovery', at(26, 6, 30), at(26, 7))] }, now);
hours.credit({ task: '稀疏计时', phase: 'focus', cycleStartMs: cycle, startMs: at(26, 4, 30), endMs: at(26, 6, 30), seconds: 600 });
hours.stop();
const hourBuckets = hours.histogram({ range: 'today', nowMs: now, cycleStartMs: cycle });
assert.equal(hourBuckets.length, 24);
assert.equal(hourBuckets[0].label, '04:00');
near(hourBuckets[0].focusSeconds, 150); near(hourBuckets[1].focusSeconds, 300); near(hourBuckets[2].focusSeconds, 150);
near(hourBuckets[2].recoverySeconds, 1800);
near(sum(hourBuckets, 'focusSeconds'), 600);
near(sum(hourBuckets, 'recoverySeconds'), 1800);
near(sum(hourBuckets, 'manualSeconds'), 1800); near(sum(hourBuckets, 'macSeconds'), 600);
assert(hourBuckets.filter(item => item.startMs >= now).every(item => item.focusSeconds + item.recoverySeconds === 0));
assert.equal(hours.histogram({ range: 'today', nowMs: now, cycleStartMs: at(26, 4, 30) })[0].label, '04:30');

// A refresh-time transition can create a first cycle longer than 24 hours.
const longStart = at(25, 4), longEnd = at(26, 6), longNow = at(26, 5, 30);
const longCycle = new Journal(undefined, longNow);
longCycle.credit({ task: '刷新过渡周期', phase: 'focus', cycleStartMs: longStart, startMs: at(26, 4, 30), endMs: at(26, 5), seconds: 1800 });
const longRange = { range: 'today', nowMs: longNow, cycleStartMs: longStart, cycleEndMs: longEnd };
const longRows = longCycle.records(longRange), longBuckets = longCycle.histogram(longRange);
assert.equal(longBuckets.length, 26);
assert.equal(longRows.length, 1);
near(sum(longRows, 'focusSeconds'), 1800);
near(sum(longBuckets, 'focusSeconds'), sum(longRows, 'focusSeconds'));
near(longBuckets[24].focusSeconds, 1800);

// A segment crossing the visible range is clipped consistently in rows and bars.
const days = new Journal({ version: 1, entries: [historicalRecovery('legacy-day-recovery', at(26, 6), at(26, 6, 10))] }, now);
days.credit({ task: '七天边界', phase: 'focus', cycleStartMs: at(19, 4), startMs: at(19, 23, 30), endMs: at(20, 0, 30), seconds: 1200 }); days.stop();
days.credit({ task: '跨午夜', phase: 'focus', cycleStartMs: at(25, 4), startMs: at(25, 23, 45), endMs: at(26, 0, 15), seconds: 900 }); days.stop();
const weekRows = days.records({ range: 'week', nowMs: now });
const clipped = weekRows.find(item => item.task === '七天边界');
assert.equal(clipped.startMs, at(20)); assert.equal(clipped.focusSeconds, 600); assert.equal(clipped.wasClipped, true);
assert.equal(days.serialize().entries.find(item => item.id === clipped.id).focusSeconds, 1200, 'Clipping never edits the stored original');
const week = days.histogram({ range: 'week', nowMs: now });
assert.equal(week.length, 7); assert.equal(week[0].label, '11/20'); assert.equal(week[6].label, '11/26');
near(week[0].focusSeconds, 600); near(week[5].focusSeconds, 450); near(week[6].focusSeconds, 450);
for (const field of ['focusSeconds', 'recoverySeconds']) near(sum(week, field), sum(weekRows, field));
near(sum(week, 'manualSeconds') + sum(week, 'macSeconds'), sum(weekRows, 'focusSeconds') + sum(weekRows, 'recoverySeconds'));
const month = days.histogram({ range: 'month', nowMs: now });
assert.equal(month.length, 30); assert.equal(month[0].label, '10/28');
for (const field of ['focusSeconds', 'recoverySeconds']) near(sum(month, field), sum(days.records({ range: 'month', nowMs: now }), field));
days.remove(clipped.id);
near(sum(days.histogram({ range: 'week', nowMs: now }), 'focusSeconds'), 900, 'Deleted records cannot contribute to bars');
assert.equal(days.serialize().entries.some(item => item.id === clipped.id), false, 'Deleting a clipped row removes the stored whole segment');

const point = new Journal(undefined, now);
point.credit({ task: '瞬时校时', phase: 'focus', cycleStartMs: cycle, startMs: at(26, 5), endMs: at(26, 5), seconds: 0.25 });
near(sum(point.histogram({ range: 'today', nowMs: now, cycleStartMs: cycle }), 'focusSeconds'), 0.25);

const full = new Journal(undefined, now);
for (let index = 0; index < MAX_ENTRIES; index++) {
  const startMs = cycle + index * 1000;
  full.credit({ task: '容量', phase: 'focus', cycleStartMs: cycle, startMs, endMs: startMs + 100, seconds: 0.1 }); full.stop();
}
const fullBefore = plain(full.serialize());
assert.throws(() => makeManual(full), /500/);
assert.deepEqual(plain(full.serialize()), fullBefore, 'A manual insert cannot silently discard itself at capacity');

// Local-day bars remain seven days when daylight saving changes their duration.
process.env.TZ = 'America/New_York';
const springStart = new Date(2026, 2, 8).getTime(), springNow = new Date(2026, 2, 8, 12).getTime();
const spring = new Journal(undefined, springNow);
assert.equal(spring.histogram({ range: 'today', nowMs: springNow, cycleStartMs: springStart }).length, 23);
const springWeek = spring.histogram({ range: 'week', nowMs: springNow });
assert.equal(springWeek.length, 7); assert.equal(springWeek[6].endMs - springWeek[6].startMs, 23 * 3600000);
const fallStart = new Date(2026, 10, 1).getTime(), fallNow = new Date(2026, 10, 1, 12).getTime();
assert.equal(new Journal(undefined, fallNow).histogram({ range: 'today', nowMs: fallNow, cycleStartMs: fallStart }).length, 25);

console.log('Passed manual input validation, 4.5-hour focus and preserved legacy recovery, 49-hour boundary, overlap prevention, source migration, active timing isolation, deletion/reload, exact histogram accounting, range clipping, midnight and DST buckets.');
