const {test}=require('node:test')
const assert=require('node:assert/strict')
const bank=require('../../prototypes/SkillTree/ai/skill-bank')

test('离线发散会匹配所选领域，去掉重名和不完整建议，遵守数量上限',()=>{
  const sources=[{name:'Python'},{name:'Excel 操作'}]
  const items=bank.suggest(sources).map(([name,usage])=>({name,usage}))
  assert.match(items[0].name,/工作簿/)
  const results=bank.candidates([{},items[0],items[1],...items],[items[0]],2)
  assert.deepEqual(results,[items[1],items[2]])
  assert.deepEqual(bank.suggest([{name:'摄影'},{name:'演讲'}]),[])
})
test('用途示例可回退到原说明，不会改写原文',()=>{
  const skill={name:'虚构技能',why:'自己写的目标'}
  assert.equal(bank.explain(skill),skill.why)
  assert.match(bank.explain({...skill,name:'Python'}),/程序/)
  assert.equal(bank.explain({name:'虚构技能'}),'')
})
