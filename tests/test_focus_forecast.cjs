const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

process.env.TZ = 'Asia/Shanghai';
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/Preview/focus-forecast.js'), 'utf8'), context);
const { History, RETENTION_MS, MAX_ENTRIES, MIN_DAYS, MAX_CYCLE_MS } = context.AttentionFocusForecast;
const plain = value => JSON.parse(JSON.stringify(value));
const at = (day, hour = 20, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const now = at(30);
let checks = 0;
const check = (name, run) => { run(); checks++; console.log('PASS', name); };
const sample = (day, minutes = 120, state = 'green', outcome = 'enough') => ({
  id: `sample-${day}-${state}`, state, outcome, cycleStartMs: at(day, 4)+['green','orange','yellow','red'].indexOf(state), cycleEndMs: at(day + 1, 4),
  focusSeconds: minutes * 60, atMs: at(day)
});
const saved = entries => ({ version: 1, entries });

check('empty, unknown-version and former self-ratings never invent a forecast', () => {
  for (const initial of [undefined, {version:2,entries:[sample(29)]}, {version:1,ratings:[sample(29)]}]) {
    const history = new History(initial, now), prediction = history.predict(now);
    assert.equal(history.entries(now).length, 0);
    assert.equal(prediction.minimumDays, MIN_DAYS);
    for (const state of ['green', 'orange', 'yellow', 'red']) {
      const p = prediction.states[state];
      assert.equal(p.status, 'insufficient'); assert.equal(p.sampleCount, 0);
      for (const field of ['minutes', 'lowMinutes', 'highMinutes', 'budgetMinutes']) assert.equal(p[field], null);
    }
  }
});

check('three distinct local dates are required independently for each of four states', () => {
  const history = new History(saved([sample(27,120),sample(28,120),sample(29,120),sample(29,60,'red')]), now);
  const p = history.predict(now).states;
  assert.equal(p.green.status, 'estimated'); assert.equal(p.green.minutes, 120);
  assert.equal(p.green.dayCount, 3); assert.equal(p.red.status, 'insufficient');
  assert.equal(p.red.sampleCount, 1); assert.equal(p.orange.sampleCount, 0);
  assert.match(p.green.explanation, /不是能力上限或单次连续专注时长/);
});

check('same-cycle confirmation updates in place with stable ID and can change labels', () => {
  const history = new History(undefined, at(30, 19));
  const first = history.record(sample(30, 100), at(30, 19));
  const next = history.record({...sample(30, 140, 'orange', 'interrupted'),cycleStartMs:first.cycleStartMs}, now);
  assert.equal(next.id, first.id); assert.equal(history.entries(now).length, 1);
  assert.equal(next.focusSeconds, 8400); assert.equal(next.state, 'orange');
  assert.equal(history.predict(now).states.orange.sampleCount, 0);
  assert.equal(history.predict(now).states.orange.totalCount, 1);
});

check('duplicate imported cycles keep only latest valid confirmation; duplicate IDs are removed', () => {
  const early = sample(29, 90), late = {...sample(29, 130, 'red'), cycleStartMs:at(29,4), atMs:at(29,21)};
  const collision = {...sample(28), id:late.id};
  const history = new History(saved([early,late,collision]),now);
  assert.equal(history.entries(now).length,1);
  assert.equal(history.entries(now)[0].state,'red');
  assert.equal(history.entries(now)[0].focusSeconds,7800);
});

check('repeated reset cycles on the same local date cannot satisfy distinct-date gate', () => {
  const extra = {...sample(29,100), id:'second-cycle',cycleStartMs:at(29,12),cycleEndMs:at(30,12)};
  const history = new History(saved([sample(28),sample(29),extra]),now);
  assert.equal(history.predict(now).states.green.sampleCount,3);
  assert.equal(history.predict(now).states.green.dayCount,2);
  assert.equal(history.predict(now).states.green.status,'insufficient');
});

check('same date gets one weighted observation, with a median for multiple cycles', () => {
  const extras = Array.from({length:15},(_,i)=>({...sample(29,600), id:`repeat-${i}`,cycleStartMs:at(29,4)+i+1}));
  const history = new History(saved([sample(27,60),sample(28,60),sample(29,600),...extras]),now);
  assert.equal(history.predict(now).states.green.minutes,60,'many samples on one day cannot outweigh two other days');
});

check('recent complete dates have greater influence; interval and point remain ordered', () => {
  const history = new History(saved([sample(1,60),sample(2,60),sample(28,150),sample(29,180)]),now);
  const p = history.predict(now).states.green;
  assert.equal(p.minutes,150);
  assert(p.lowMinutes<=p.minutes && p.highMinutes>=p.minutes);
  assert.equal(p.budgetMinutes,150);
});

check('interrupted and quota-censored observations stay visible but never train predictions', () => {
  const history = new History(saved([sample(24,100),sample(25,100),sample(26,100),
    sample(27,10,'green','interrupted'),sample(28,240,'green','limited'),sample(29,240,'green','limited')]),now);
  const p = history.predict(now).states.green;
  assert.equal(p.sampleCount,3); assert.equal(p.totalCount,6); assert.equal(p.excludedCount,3);
  assert.equal(p.minutes,100); assert.equal(history.entries(now).length,6);
});

check('historical estimates remain uncapped; suggested budgets round to five and stay within 30–240', () => {
  const entries = [27,28,29].flatMap(day=>[sample(day,470),sample(day,7,'red'),sample(day,122.9,'yellow')]);
  const p = new History(saved(entries),now).predict(now).states;
  assert.equal(p.green.minutes,470); assert.equal(p.green.budgetMinutes,240);
  assert.equal(p.red.minutes,7); assert.equal(p.red.budgetMinutes,30);
  assert.equal(p.yellow.minutes,122.9); assert.equal(p.yellow.budgetMinutes,125);
});

check('four-state ordering is not fabricated from state colors', () => {
  const entries = [27,28,29].flatMap(day=>[sample(day,60),sample(day,150,'red')]);
  const p = new History(saved(entries),now).predict(now).states;
  assert.equal(p.green.budgetMinutes,60); assert.equal(p.red.budgetMinutes,150);
});

check('record rejects missing outcome, bad labels, future time and physically impossible duration', () => {
  const history = new History(undefined,now), good=sample(30);
  const invalid = [null,{}, {...good,outcome:undefined}, {...good,outcome:'other'}, {...good,state:'smooth'},
    {...good,state:'__proto__'}, {...good,focusSeconds:59.9}, {...good,focusSeconds:NaN},
    {...good,focusSeconds:'7200'}, {...good,focusSeconds:Infinity}, {...good,focusSeconds:17*3600},
    {...good,cycleStartMs:now+1}, {...good,cycleEndMs:now}, {...good,cycleStartMs:NaN},
    {...good,cycleEndMs:good.cycleStartMs+MAX_CYCLE_MS+1}];
  for (const input of invalid) assert.throws(()=>history.record(input,now));
  assert.equal(history.entries(now).length,0);
  assert.throws(()=>history.record(good,NaN)); assert.throws(()=>new History(undefined,Infinity));
  const minimum = history.record({...good,focusSeconds:60},now);
  assert.equal(minimum.focusSeconds,60);
});

check('loading sanitizes future/malformed samples and strips task names and arbitrary metadata', () => {
  const good={...sample(29),task:'private text',note:'not retained'};
  const bad = [{...sample(28),atMs:now+1}, {...sample(27),focusSeconds:0},
    {...sample(26),outcome:undefined}, {...sample(25),id:'../bad'}, {...sample(24),atMs:'timestamp'}];
  const history=new History(saved([good,...bad]),now);
  assert.equal(history.entries(now).length,1);
  assert.deepEqual(Object.keys(history.entries(now)[0]).sort(),['id','state','outcome','cycleStartMs','cycleEndMs','focusSeconds','atMs'].sort());
  const recorded=history.record({...sample(30),task:'another private text'},now);
  assert.equal(recorded.task,undefined); assert(!JSON.stringify(history.serialize(now)).includes('private text'));
});

check('same-cycle changed use invalidates confirmation while other cycles remain untouched', () => {
  const history=new History(saved([sample(28),sample(29),sample(30)]),now);
  assert.equal(history.invalidateCycle(at(30,4),7200),false);
  assert.equal(history.invalidateCycle(at(30,4),7200.01),true);
  assert.equal(history.entries(now).length,2);
  assert.equal(history.predict(now).states.green.status,'insufficient');
  assert.equal(history.invalidateCycle(at(27,4),7200),false);
  assert.throws(()=>history.invalidateCycle(at(30,4),NaN));
  assert.throws(()=>history.invalidateCycle(-1,7200));
});

check('delete re-evaluates sample gate and reports missing IDs without side effects', () => {
  const history=new History(saved([sample(27),sample(28),sample(29)]),now);
  assert.equal(history.remove('sample-29-green'),true);
  assert.equal(history.remove('sample-29-green'),false);
  assert.equal(history.predict(now).states.green.dayCount,2);
  assert.equal(history.predict(now).states.green.status,'insufficient');
});

check('returned records, entries and saved snapshots are isolated copies; reload preserves valid data', () => {
  const history=new History(undefined,now);
  const result=history.record(sample(30),now); result.state='red';
  const list=history.entries(now); list[0].focusSeconds=1; list.push(sample(29));
  const snapshot=history.serialize(now); snapshot.entries[0].outcome='limited';
  assert.equal(history.entries(now).length,1); assert.equal(history.entries(now)[0].state,'green');
  assert.equal(history.entries(now)[0].focusSeconds,7200); assert.equal(history.entries(now)[0].outcome,'enough');
  assert.deepEqual(plain(new History(history.serialize(now),now).serialize(now)),plain(history.serialize(now)));
  const before=history.entries(now)[0].id;
  history.remove(before);
  const second=history.record(sample(30),now); assert.notEqual(second.id,before);
});

check('retention is 30 days, capacity is bounded, clock rollback cannot resurrect or record', () => {
  const boundary={...sample(0),atMs:now-RETENTION_MS};
  const expired={...sample(-1),atMs:now-RETENTION_MS-1};
  const history=new History(saved([boundary,expired]),now);
  assert.equal(history.entries(now).length,1);
  assert.equal(history.entries(now+1).length,0);
  assert.equal(history.entries(now).length,0);
  assert.throws(()=>history.record(sample(30),now),/系统时间/);
  const many=Array.from({length:70},(_,i)=>({...sample(29),id:`capacity-${i}`,cycleStartMs:at(29,4)+i,atMs:at(29)+i}));
  const bounded=new History(saved(many),now);
  assert.equal(bounded.entries(now).length,MAX_ENTRIES);
  assert.equal(bounded.entries(now)[MAX_ENTRIES-1].id,'capacity-10');
});

check('local reset-date attribution handles midnight and DST day lengths', () => {
  const previousTZ=process.env.TZ; process.env.TZ='America/New_York';
  try {
    const date=(day,hour)=>new Date(2026,10,day,hour).getTime();
    const entries=[1,2,3].map(day=>({id:`dst-${day}`,state:'green',outcome:'enough',
      cycleStartMs:date(day,0),cycleEndMs:date(day+1,0),atMs:date(day,23),focusSeconds:7200}));
    assert.equal(entries[0].cycleEndMs-entries[0].cycleStartMs,25*3600000);
    const history=new History(saved(entries),date(4,12));
    assert.equal(history.predict(date(4,12)).states.green.dayCount,3);
    assert.equal(history.predict(date(4,12)).states.green.minutes,120);
  } finally {process.env.TZ=previousTZ;}
});

console.log(`${checks} focus forecast checks passed`);
