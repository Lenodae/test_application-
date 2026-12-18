const {test} = require('node:test')
const assert = require('node:assert/strict')
const {status, setStatus, unlock, master, next, opensAfterMastery} = require('../../prototypes/SkillTree/nodes/tree')
const {summary, record} = require('../../prototypes/SkillTree/practice/practice')
const {maps, skills, demo} = require('../../prototypes/SkillTree/data/example')
const skill = id => skills.find(s => s.id === id)
const fresh = () => demo('2026-01-02', '2026-01-01')

test('每个技能有唯一位置，所有前置技能都能沿图找到', () => {
  const ids = Object.values(maps).flatMap(m => m.rows.flat())
  assert.equal(ids.length, new Set(ids).size)
  assert.deepEqual(ids.sort(), skills.map(s=>s.id).sort())
  for (const map of Object.values(maps)) {
    const seen = new Set()
    for (const row of map.rows) {
      for (const id of row) {
        assert.ok(skill(id).requires.every(parent => seen.has(parent)))
      }
      row.forEach(id=>seen.add(id))
    }
    assert.ok(seen.has(map.start))
  }
})

test('四种状态可来回切换，保留练习记录且不虚增时长', () => {
  for (const id of ['chart','evidence','axes']) {
    const p=fresh(), entries=structuredClone(p.entries)
    for (const from of ['locked','ready','active','done']) {
      setStatus(skill(id),p,from)
      for (const to of ['locked','ready','active','done']) {
        const copy=structuredClone(p)
        assert.equal(setStatus(skill(id),copy,to),from!==to)
        assert.equal(status(skill(id),JSON.parse(JSON.stringify(copy))),to)
        assert.deepEqual(copy.entries,entries)
        assert.equal(copy.mastered.filter(item=>item===id).length,to==='done'?1:0)
      }
    }
  }
})

test('手动锁定优先于前置条件，仍可直接解锁或重新掌握', () => {
  const p=fresh()
  unlock(skill('caption'),p)
  setStatus(skill('caption'),p,'locked')
  assert.deepEqual(master(skills,p,'chart'),[])
  assert.equal(status(skill('caption'),p),'locked')
  assert.equal(unlock(skill('caption'),p),true)
  assert.equal(status(skill('caption'),p),'ready')
  setStatus(skill('chart'),p,'ready')
  assert.equal(status(skill('caption'),p),'ready')
  master(skills,p,'chart')
  assert.equal(status(skill('chart'),p),'done')
  assert.equal(p.manualStates.chart,undefined)
})

test('跳过前驱直接掌握，不补记练习、解锁或前驱进度', () => {
  const p=fresh()
  const expected=structuredClone(p)
  expected.mastered.push('evidence')
  assert.equal(status(skill('evidence'),p),'locked')
  master(skills,p,'evidence')
  master(skills,p,'evidence')
  assert.deepEqual(p,expected)
  setStatus(skill('chart'),p,'locked')
  assert.equal(status(skill('evidence'),p),'done')
  const changed={...skill('evidence'),requires:['question']}
  assert.equal(status(changed,p),'done')
})

test('增加未掌握的前驱或退回前驱状态不会锁住已开始的技能', () => {
  const p=fresh()
  const changed={...skill('chart'),requires:['difference']}
  assert.equal(status(changed,p),'active')
  setStatus(skill('axes'),p,'ready')
  assert.equal(status(skill('chart'),p),'active')
  assert.ok(!opensAfterMastery(skills,p,'axes').includes(skill('chart')))
})

test('默认按前置条件自动开放后续练习', () => {
  const p=fresh()
  assert.equal(status(skill('chart'),p),'active')
  assert.equal(status(skill('evidence'),p),'locked')
  assert.deepEqual(master(skills,p,'chart').map(s=>s.id),['caption'])
  assert.equal(status(skill('evidence'),p),'locked')
  master(skills,p,'difference')
  assert.equal(status(skill('evidence'),p),'ready')
  assert.equal(status(skill('paper'),p),'locked')
})

test('跳过多个前置条件仅解锁当前技能，旧进度可用，后续不会重复通知', () => {
  const p=fresh()
  const original=structuredClone(p)
  assert.equal(unlock(skill('evidence'),p),true)
  assert.equal(unlock(skill('evidence'),p),false)
  assert.deepEqual(p,{...original,unlocked:['evidence']})
  assert.equal(status(skill('evidence'),JSON.parse(JSON.stringify(p))),'ready')
  assert.equal(status(skill('chart'),p),'active')
  assert.equal(status(skill('difference'),p),'ready')
  assert.equal(status(skill('paper'),p),'locked')
  assert.deepEqual(master(skills,p,'chart').map(s=>s.id),['caption'])
  assert.deepEqual(opensAfterMastery(skills,p,'difference').map(s=>s.id),['question'])
  assert.deepEqual(master(skills,p,'difference').map(s=>s.id),['question'])
})

test('练习时间超过预计值仍需手动确认，仅按技能记一次', () => {
  const p=fresh()
  assert.equal(next(skills,'chart').length,2)
  record(p.entries,'chart','2026-01-02',120,'练习')
  record(p.entries,'chart','2026-01-02',0,'补记成果')
  const {total,today}=summary(p.entries,'chart','2026-01-02')
  assert.equal(total,200)
  assert.equal(today,145)
  assert.equal(summary(p.entries,'chart','2026-01-03').today,0)
  assert.equal(status(skill('chart'),p),'active')
  for(const value of [-1, 1.5, NaN, 1441, 0]) {
    assert.throws(()=>record(p.entries,'chart','2026-01-02',value,''))
  }
})

test('子技能和整体独立判断，掌握组合条件只开放练习', () => {
  const p=fresh()
  master(skills,p,'write')
  master(skills,p,'convert')
  assert.equal(status(skill('files'),p),'active')
  assert.equal(status(skill('reports'),p),'locked')
  master(skills,p,'files')
  assert.equal(status(skill('reports'),p),'ready')
  record(p.entries,'reports','2026-01-02',10,'练习合并')
  assert.equal(status(skill('reports'),p),'active')
})

test('按功能归类的页面资源均在入口目录下，离线加载无需跨目录访问', () => {
  const {readFileSync,realpathSync} = require('node:fs')
  const {resolve,sep} = require('node:path')
  const base = realpathSync(resolve(__dirname,'../../prototypes/SkillTree'))
  const html = readFileSync(resolve(base,'index.html'),'utf8')
  const assets = Array.from(html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/g),m=>m[1])
  assert.ok(assets.includes('practice/practice.js'))
  assert.ok(assets.includes('data/storage.js'))
  assert.ok(assets.includes('ui/style.css'))
  assert.equal(assets.length,new Set(assets).size)
  for (const asset of assets) {
    assert.match(asset,/^[a-z-]+\/[a-z-]+\.(js|css)$/)
    assert.ok(realpathSync(resolve(base,asset)).startsWith(base+sep),asset)
  }
})
