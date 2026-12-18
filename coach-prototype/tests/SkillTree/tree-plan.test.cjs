const {test}=require('node:test')
const assert=require('node:assert/strict')
const plan=require('../../prototypes/SkillTree/ai/tree-plan')
const example=require('../../prototypes/SkillTree/ai/web-example')
const library=require('../../prototypes/SkillTree/nodes/library')

test('整树的每一步都有练习、验收和通往唯一核心的衔接理由',()=>{
  const data=plan.validate(example,10)
  let id=0
  const {tree,nodes}=plan.build(data,'网页应用',library,()=>String(++id))
  assert.equal(tree.coreId,nodes.at(-1).id)
  assert.equal(tree.rows.length,5)
  assert.equal(tree.rows.flat().length,9)
  for (const node of nodes) {
    assert.match(node.why,/练习 · .+\n\n验收 · .+/)
    for (const from of node.requires) assert.ok(node.relations[from].reason)
  }
})

test('拒绝截断、缺口、循环、重复、占位和只堆砌名称的生成结果',()=>{
  assert.throws(()=>plan.validate(example,8))
  for (const change of [
    nodes=>nodes[2].parents[0].from=4,
    nodes=>nodes[3].parents[0].from=2,
    nodes=>nodes[3].name=nodes[0].name,
    nodes=>nodes[1].name='未命名节点 2',
    nodes=>nodes[1].check='',
    nodes=>nodes[2].parents[0].reason='',
    nodes=>nodes.at(-1).parents.pop(),
    nodes=>nodes[2].parents[0].kind='随便',
    nodes=>nodes[2].parents[0].from=12
  ]) {
    const copy=structuredClone(example)
    change(copy.nodes)
    assert.throws(()=>plan.validate(copy,10))
  }
})
