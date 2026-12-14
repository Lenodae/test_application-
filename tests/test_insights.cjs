const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

process.env.TZ = 'Asia/Shanghai';
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview/attention-insights.js'), 'utf8'), context);
const { Ratings, RETENTION_MS, MAX_RATINGS, MAX_CONTINUOUS_SECONDS } = context.AttentionInsights;
const at = (day, hour = 10, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const now = at(26, 11);
const plain = value => JSON.parse(JSON.stringify(value));
const saved = ratings => ({ version: 1, ratings });
const row = (id, day, state = 'smooth', hour = 10, minute = 0) => ({ id, state, atMs: at(day, hour, minute), continuousSeconds: 1800 });

const empty = new Ratings(undefined, now);
assert.equal(empty.predict(now).status, 'insufficient');
assert.equal(empty.predict(now).sampleCount, 0);
assert.equal(empty.predict(now).dayCount, 0);
assert.equal(empty.predict(now).tendency, null);
assert.equal(empty.predict(now).averageScore, null);
assert.equal(empty.predict(now).slot.label, '10:00–12:00');
assert.match(empty.predict(now).explanation, /至少需要 5 次且覆盖 3 天/);
assert.equal(empty.predict(at(26, 23)).slot.label, '22:00–24:00');
assert.throws(() => new Ratings(undefined, NaN));

const add = new Ratings(undefined, now);
const first = add.record('smooth', 2700.25, now);
assert.equal(first.state, 'smooth');
assert.equal(first.atMs, now);
assert.equal(first.continuousSeconds, 2700.25);
first.state = 'strained';
assert.equal(add.entries(now)[0].state, 'smooth', 'Returned samples are copies');
const second = add.record('normal', 2701, now + 1000);
assert.notEqual(second.id, first.id);
assert.equal(add.entries(now + 1000)[0].id, second.id);
const reload = new Ratings(add.serialize(now + 1000), now + 1000);
assert.deepEqual(plain(reload.serialize(now + 1000)), plain(add.serialize(now + 1000)));
assert.notEqual(reload.record('strained', 2702, now + 1000).id, second.id, 'IDs stay unique after reloading');
const copy = reload.serialize(now + 1000); copy.ratings[0].state = 'strained';
assert.equal(reload.entries(now + 1000).find(item => item.id === first.id).state, 'smooth');

const beforeInvalid = plain(add.serialize(now + 1000));
for (const state of [null, '', 'unknown', '__proto__', 'toString', {}, 1]) {
  assert.throws(() => add.record(state, 0, now + 1000));
}
for (const seconds of [-1, NaN, Infinity, '3', null, MAX_CONTINUOUS_SECONDS + 1]) {
  assert.throws(() => add.record('normal', seconds, now + 1000));
  assert.throws(() => add.predict(now + 1000, seconds));
}
assert.throws(() => add.record('normal', 0, now));
assert.throws(() => add.record('normal', 0, Infinity));
assert.throws(() => add.entries(NaN));
assert.deepEqual(plain(add.serialize(now + 1000)), beforeInvalid, 'Rejected input does not change samples');

const invalid = [null, {}, { ...row('bad-state', 25), state: 'bad' },
  { ...row('bad-at', 25), atMs: NaN }, { ...row('bad-future', 25), atMs: now + 1 },
  { ...row('bad-old', 25), atMs: now - RETENTION_MS - 1 },
  { ...row('bad-id', 25), id: '<script>' }, { ...row('bad-seconds', 25), continuousSeconds: -1 }];
const cleaned = new Ratings(saved([...invalid, { ...row('keep', 25), task: 'private task', extra: true }, row('keep', 24)]), now);
assert.equal(cleaned.entries(now).length, 1);
assert.deepEqual(Object.keys(cleaned.entries(now)[0]).sort(), ['atMs', 'continuousSeconds', 'id', 'state']);
assert.equal(new Ratings({ version: 2, ratings: [row('future-version', 25)] }, now).entries(now).length, 0);
assert.equal(new Ratings({ version: 1, ratings: {} }, now).entries(now).length, 0);

const oneDay = new Ratings(saved(Array.from({ length: 20 }, (_, index) => row(`one-${index}`, 25))), now);
assert.equal(oneDay.predict(now).sampleCount, 20);
assert.equal(oneDay.predict(now).dayCount, 1);
assert.equal(oneDay.predict(now).status, 'insufficient', 'Repeated clicks do not create observation days');
const fourDays = new Ratings(saved([row('a', 21), row('b', 22), row('c', 23), row('d', 24)]), now);
assert.equal(fourDays.predict(now).status, 'insufficient', 'Enough dates without five samples is insufficient');
const fiveSamples = new Ratings(saved([row('a', 23), row('b', 23), row('c', 24), row('d', 24), row('e', 25)]), now);
assert.equal(fiveSamples.predict(now).status, 'estimated');
assert.equal(fiveSamples.predict(now).dayCount, 3);
assert.equal(fiveSamples.predict(now).sampleCount, 5);
assert.equal(fiveSamples.predict(now).tendency, 'smooth');
assert.equal(fiveSamples.predict(now).averageScore, 2);
const longWork = fiveSamples.predict(now, 6 * 3600);
assert.equal(longWork.tendency, fiveSamples.predict(now, 0).tendency, 'Elapsed work is not an unvalidated fatigue model');
assert.equal(longWork.currentContinuousSeconds, 21600);
assert.match(longWork.continuousExplanation, /不据此断言/);
assert.match(longWork.explanation, /不是当前注意力测量/);

const balanced = new Ratings(saved([
  ...Array.from({ length: 90 }, (_, index) => row(`repeat-${index}`, 23, 'smooth')),
  row('day-two', 24, 'strained'), row('day-three', 25, 'strained')
]), now).predict(now);
assert.equal(balanced.dayCount, 3);
assert.equal(balanced.sampleCount, 92);
assert(Math.abs(balanced.averageScore - 2 / 3) < 1e-12, 'All dates have equal weight despite repeated same-day ratings');
assert.equal(balanced.tendency, 'normal');
const strained = new Ratings(saved([row('a', 23, 'strained'), row('b', 23, 'strained'), row('c', 24, 'strained'), row('d', 24, 'strained'), row('e', 25, 'strained')]), now);
assert.equal(strained.predict(now).tendency, 'strained');

const slots = new Ratings(saved([row('outside-before', 25, 'smooth', 9, 59), row('inside-start', 25, 'normal', 10), row('inside-end', 24, 'strained', 11, 59), row('outside-after', 23, 'smooth', 12)]), now);
assert.equal(slots.predict(now).sampleCount, 2, 'Two-hour windows include their start and exclude their end');
assert.equal(slots.predict(at(26, 12)).sampleCount, 1);
const midnight = new Ratings(saved([row('late', 25, 'smooth', 23, 59), row('early', 26, 'normal', 0)]), now);
assert.equal(midnight.predict(at(26, 23)).sampleCount, 1);
assert.equal(midnight.predict(at(27, 0)).sampleCount, 1, 'Local midnight belongs to the new day and first slot');

const boundary = { id: 'retention-boundary', state: 'normal', atMs: now - RETENTION_MS, continuousSeconds: 0 };
const retained = new Ratings(saved([boundary, { ...boundary, id: 'too-old', atMs: boundary.atMs - 1 }]), now);
assert.equal(retained.entries(now).length, 1);
assert.equal(retained.entries(now + 1).length, 0);
assert.equal(retained.entries(now).length, 0, 'Clock rollback does not restore a pruned sample');
const many = new Ratings(saved(Array.from({ length: 510 }, (_, index) => ({ id: `limit-${index}`, state: 'normal', atMs: now - 510 + index, continuousSeconds: index }))), now);
assert.equal(many.entries(now).length, MAX_RATINGS);
assert.equal(many.entries(now).at(-1).id, 'limit-10');
many.record('smooth', 0, now);
assert.equal(many.serialize(now).ratings.length, MAX_RATINGS);
assert.equal(many.entries(now).at(-1).id, 'limit-11');
const simultaneous = new Ratings(undefined, now);
let latest;
for (let index = 0; index <= MAX_RATINGS; index++) latest = simultaneous.record('normal', 0, now);
assert.equal(simultaneous.entries(now).length, MAX_RATINGS);
assert.equal(simultaneous.entries(now)[0].id, latest.id, 'Insertion order preserves newest samples even within one millisecond');

assert.equal(fiveSamples.remove('e'), true);
assert.equal(fiveSamples.predict(now).status, 'insufficient', 'Deletion immediately withdraws unsupported estimates');
assert.equal(fiveSamples.remove('e'), false);
assert.equal(new Ratings(fiveSamples.serialize(now), now).entries(now).some(item => item.id === 'e'), false);
fiveSamples.clear();
assert.equal(fiveSamples.entries(now).length, 0);
assert.equal(new Ratings(fiveSamples.serialize(now), now).predict(now).sampleCount, 0);

// Day grouping uses local dates, including a DST fall-back hour, not UTC days.
process.env.TZ = 'America/New_York';
const dstNow = new Date('2026-11-02T06:30:00Z').getTime();
const dst = new Ratings(saved([
  { id: 'first-one-am', state: 'smooth', atMs: Date.parse('2026-11-01T05:30:00Z'), continuousSeconds: 0 },
  { id: 'second-one-am', state: 'strained', atMs: Date.parse('2026-11-01T06:30:00Z'), continuousSeconds: 0 }
]), dstNow).predict(dstNow);
assert.equal(dst.slot.startHour, 0);
assert.equal(dst.sampleCount, 2);
assert.equal(dst.dayCount, 1, 'Repeated daylight-saving hour is still one local observation day');
process.env.TZ = 'Asia/Shanghai';

console.log('Passed local self-rating validation, copy isolation, persistence, sample/day thresholds, equal-day weighting, time-slot boundaries, retention/caps, deletion, clock rollback and DST; work duration does not imply fatigue.');
