const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),context=vm.createContext({});
const html=fs.readFileSync(path.join(root,'src/Preview/attention-timer.html'),'utf8');
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],context);
vm.runInContext(fs.readFileSync(path.join(root,'src/Preview/focus-forecast.js'),'utf8'),context);
const {Timer}=context.AttentionTimerCore,{reviewAvailable}=context.AttentionFocusForecast;
const now=new Date('2026-12-06T20:00:00+08:00').getTime();let checks=0;
function check(label,fn){fn();checks++;console.log('PASS',label);}
function timer(used,budget=240){const s=new Timer(undefined,now).serialize();s.focusUsedSeconds=used;s.activeSettings.budgetMinutes=budget;s.settings.budgetMinutes=budget;return new Timer(s,now);}
check('30 minutes and one second stays closed; exact 30 minutes opens',()=>{assert.equal(reviewAvailable(timer(12599).view()),false);assert.equal(reviewAvailable(timer(12600).view()),true);});
check('fractional seconds cannot be rounded into eligibility',()=>assert.equal(reviewAvailable(timer(12599.999).view()),false));
check('last half-hour and exhausted day remain eligible',()=>{assert.equal(reviewAvailable(timer(13000).view()),true);assert.equal(reviewAvailable(timer(14400).view()),true);});
check('fresh 30-minute budget and under-one-minute use do not invite self-rating',()=>{assert.equal(reviewAvailable(timer(0,30).view()),false);assert.equal(reviewAvailable(timer(59,30).view()),false);assert.equal(reviewAvailable(timer(60,30).view()),true);});
check('gate uses actual cycle budget even after future defaults change',()=>{let t=timer(12600);t.updateSettings({budgetMinutes:60},now,{preserveToday:true});assert.equal(reviewAvailable(t.view()),true);t=timer(3600);t.updateSettings({budgetMinutes:60},now,{preserveToday:true});assert.equal(reviewAvailable(t.view()),false);});
check('refund above thirty minutes closes gate',()=>{const t=timer(12600);assert.equal(reviewAvailable(t.view()),true);t.refundRecord({cycleStartMs:t.view().cycleStartMs,phase:"focus",source:"mac",focusSeconds:120,recoverySeconds:0},now);assert.equal(reviewAvailable(t.view()),false);});
check('daily reset closes eligibility and does not reuse yesterday balance',()=>{const t=timer(12600);t.tick(t.view().nextResetMs+1000,0);assert.equal(reviewAvailable(t.view()),false);});
check('reload preserves eligibility without changing timer values',()=>{const t=timer(12600);const before=JSON.stringify(t.serialize());assert.equal(reviewAvailable(new Timer(t.serialize(),now).view()),true);assert.equal(JSON.stringify(t.serialize()),before);});
check('malformed gate data cannot enable input',()=>{for(const v of [null,{}, {focusUsedSeconds:60,focusRemainingSeconds:NaN},{focusUsedSeconds:60,focusRemainingSeconds:-1},{focusUsedSeconds:Infinity,focusRemainingSeconds:0}])assert.equal(reviewAvailable(v),false);});
console.log(JSON.stringify({ok:true,checks}));
const {History}=context.AttentionFocusForecast;
const point=(offset=0)=>({state:'green',outcome:'ongoing',cycleStartMs:now-8*3600000-offset,cycleEndMs:now+16*3600000-offset,focusSeconds:12600});
check('instant review persists its observed usage while later timing and corrections continue',()=>{
 const h=new History(undefined,now);const first=h.record(point(),now);
 for(const used of [12601,13000,12000,0])assert.equal(h.invalidateCycle(first.cycleStartMs,used),false);
 const reloaded=new History(h.serialize(now+1000),now+1000);
 assert.equal(reloaded.entries(now+1000)[0].id,first.id);assert.equal(reloaded.entries(now+1000)[0].focusSeconds,12600);
});
check('same day updates one instant review and preserves its stable identity',()=>{
 const h=new History(undefined,now),first=h.record(point(),now);
 const next=h.record({...point(),state:'red',focusSeconds:12700},now+100000);
 assert.equal(next.id,first.id);assert.equal(h.entries(now+100000).length,1);assert.equal(next.state,'red');assert.equal(next.focusSeconds,12700);
});
check('three instant reviews never masquerade as complete days for quota advice',()=>{
 const h=new History(undefined,now-3*86400000);
 for(const days of [3,2,1])h.record(point(days*86400000),now-days*86400000);
 const p=h.predict(now).states.green;assert.equal(p.totalCount,3);assert.equal(p.excludedCount,3);assert.equal(p.sampleCount,0);assert.equal(p.budgetMinutes,null);
});
check('legacy complete-day estimate remains usable and is not biased by instant reviews',()=>{
 const h=new History(undefined,now-6*86400000);
 for(const days of [6,5,4])h.record({...point(days*86400000),outcome:'enough',focusSeconds:6000},now-days*86400000);
 for(const days of [3,2,1])h.record(point(days*86400000),now-days*86400000);
 assert.equal(h.predict(now).states.green.minutes,100);assert.equal(h.predict(now).states.green.sampleCount,3);
 const latest=h.entries(now)[0];assert(h.remove(latest.id));assert.equal(h.entries(now).length,5);
});
check('old final-day confirmation still invalidates when its recorded total changes',()=>{
 const h=new History(undefined,now);h.record({...point(),outcome:'enough'},now);
 assert(h.invalidateCycle(point().cycleStartMs,12601));assert.equal(h.entries(now).length,0);
});
check('rollover keeps prior instant review separately and retention still expires it',()=>{
 const h=new History(undefined,now);const first=h.record(point(),now);
 const tomorrow=now+86400000;h.record({...point(),cycleStartMs:point().cycleStartMs+86400000,cycleEndMs:point().cycleEndMs+86400000},tomorrow);
 assert.equal(h.entries(tomorrow).length,2);assert(h.entries(tomorrow).some(e=>e.id===first.id));
 assert.equal(h.entries(now+32*86400000).length,0);
});
console.log(JSON.stringify({ok:true,totalChecks:checks}));
