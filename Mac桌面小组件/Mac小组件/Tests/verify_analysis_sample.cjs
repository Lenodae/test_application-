// Deterministic synthetic data only. Runs current packaged-equivalent production modules.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
process.env.TZ='Asia/Shanghai';
const root=path.resolve(__dirname,'../..'),out=path.join(root,'output/分析验证-2026-12-06');
fs.mkdirSync(out,{recursive:true});
const ctx=vm.createContext({});
for(const n of ['focus-forecast','focus-distribution','energy-analysis'])vm.runInContext(fs.readFileSync(path.join(root,'Mac小组件/Web',n+'.js'),'utf8'),ctx);
const now=Date.parse('2026-12-06T20:00:00+08:00'),day=86400000;
const at=(ago,h,m=0)=>new Date(2026,11,6-ago,h,m).getTime();
const forecastEntries=[];
for(const [i,state] of ['green','orange','yellow','red'].entries())for(let n=0;n<3;n++){
 const ago=i*3+n+1,start=at(ago,4);
 forecastEntries.push({id:`synthetic-${state}-${n}`,state,outcome:'enough',cycleStartMs:start,cycleEndMs:start+day,focusSeconds:[150,105,80,35][i]*60,atMs:at(ago,20)});
}
for(const [ago,outcome,minutes] of [[13,'interrupted',10],[14,'limited',240]])forecastEntries.push({id:`synthetic-${outcome}`,state:'green',outcome,cycleStartMs:at(ago,4),cycleEndMs:at(ago-1,4),focusSeconds:minutes*60,atMs:at(ago,20)});
const forecast=new ctx.AttentionFocusForecast.History({version:1,entries:forecastEntries},now).predict(now);
let checks=0;const check=(label,fn)=>{fn();checks++;console.log('PASS',label);};
check('four state references match independent expected minutes',()=>{for(const [s,v]of Object.entries({green:150,orange:105,yellow:80,red:35})){assert.equal(forecast.states[s].minutes,v);assert.equal(forecast.states[s].budgetMinutes,v);assert.equal(forecast.states[s].dayCount,3);}});
check('interruption and quota-ended records excluded',()=>{assert.equal(forecast.states.green.excludedCount,2);assert.equal(forecast.states.green.totalCount,5);});
const short=new ctx.AttentionFocusForecast.History({version:1,entries:forecastEntries.slice(0,2)},now).predict(now);
check('two days cannot produce a prediction',()=>{assert.equal(short.states.green.status,'insufficient');assert.equal(short.states.green.minutes,null);});
const journal=[],ratings=[],daily=[];
for(let ago=6;ago>=0;ago--){
 for(const [source,h,m,endh,endm] of [['mac',9,30,11,0],['manual',14,0,14,30]]){
  const startMs=at(ago,h,m),endMs=at(ago,endh,endm);
  journal.push({id:`synthetic-${ago}-${source}`,task:'模拟验证',phase:'focus',source,cycleStartMs:at(ago,4),startMs,endMs,focusSeconds:(endMs-startMs)/1000,recoverySeconds:0});
 }
 ratings.push({id:`synthetic-rating-${ago}`,state:'smooth',atMs:at(ago,10),continuousSeconds:1800});
 daily.push({day:new Date(at(ago,12)).toLocaleDateString('sv-SE'),status:'completed',sleepHours:7,feeling:ago<4?'good':ago<6?'tired':'energized',beverage:ago<4?'none':'coffee',reminderMinutes:50,mode:'auto',atMs:at(ago,8),feelingAtMs:at(ago,8)});
}
const distribution=ctx.AttentionFocusDistribution.report(journal,ratings,{range:'week',nowMs:now});
check('7 days total 840 minutes: 630 automatic + 210 manual',()=>{assert.equal(distribution.totalSeconds,840*60);assert.equal(distribution.macSeconds,630*60);assert.equal(distribution.manualSeconds,210*60);assert.equal(distribution.recordedDays,7);});
check('cross-hour split matches hand calculation for all 24 bins',()=>{for(let h=0;h<24;h++)assert.equal(distribution.hours[h].focusSeconds,({9:210,10:420,14:210}[h]||0)*60);});
check('self-ratings establish smoothness independently of time totals',()=>{assert.equal(distribution.smoothSlots.length,1);assert.equal(distribution.smoothSlots[0].startHour,10);assert.equal(distribution.smoothSlots[0].dayCount,7);assert.equal(ctx.AttentionFocusDistribution.report(journal,[],{nowMs:now}).smoothSlots.length,0);});
const energy=ctx.AttentionEnergyAnalysis.report(daily,{period:'week',nowMs:now});
check('weekly feelings and sleep match known input',()=>{assert.equal(energy.completedDays,7);assert.equal(energy.medianLabel,'还不错');assert.equal(energy.medianSleepHours,7);for(const x of energy.distribution)assert.equal(x.days,{good:4,tired:2,energized:1,exhausted:0}[x.feeling]);});
check('empty data gives no energy conclusion',()=>{const empty=ctx.AttentionEnergyAnalysis.report([],{nowMs:now});assert.equal(empty.status,'insufficient');assert.equal(empty.medianLabel,null);});
const inputs={synthetic:true,asOf:'2026-12-06T20:00:00+08:00',forecastEntries,journal,ratings,daily};
fs.writeFileSync(path.join(out,'inputs.json'),JSON.stringify(inputs,null,2));
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({synthetic:true,version:'1.35',checks,forecast,distribution,energy,insufficient:short},null,2));
console.log(JSON.stringify({ok:true,checks,forecast:Object.fromEntries(Object.entries(forecast.states).map(([k,v])=>[k,v.minutes])),focusMinutes:distribution.totalSeconds/60,energy:energy.medianLabel}));
