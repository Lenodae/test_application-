const {test} = require('node:test')
const assert = require('node:assert/strict')
const Library = require('../../prototypes/SkillTree/nodes/library')
const {maps, skills, demo} = require('../../prototypes/SkillTree/data/example')
const sample = () => structuredClone({maps, skills, progress:demo('2026-01-02','2026-01-01')})
const blank = {name:'',why:'',estimate:null,requires:[]}

test('旧用途与原说明合并一次，重复文本不重复显示，仍可搜索和复制',()=>{
  const db=sample()
  const [a,b,c]=db.skills
  const original=a.why
  a.usage='周报复核'
  b.usage=b.why
  c.why=''
  c.usage='使用场景'
  Library.mergeDescriptions(db.skills)
  Library.mergeDescriptions(db.skills)
  assert.equal(a.why,original+'\n\n周报复核')
  assert.equal(b.why,skills[1].why)
  assert.equal(c.why,'使用场景')
  assert.equal(Library.search(db,'周报复核','node')[0].item.id,a.id)
  Library.duplicate(db,'talk',a.id,'copy')
  assert.equal(db.skills.find(s=>s.id==='copy').why,a.why)
})

test('删除节点或整棵树时清除对应的自主解锁记录',()=>{
  const db=sample()
  db.progress.unlocked=['paper','defense','reports']
  db.progress.manualStates={paper:'active',question:'ready',files:'locked'}
  Library.remove(db,'talk','paper')
  assert.deepEqual(db.progress.manualStates,{question:'ready',files:'locked'})
  assert.deepEqual(db.progress.unlocked,['defense','reports'])
  Library.remove(db,'talk')
  assert.deepEqual(db.progress.manualStates,{files:'locked'})
  assert.deepEqual(db.progress.unlocked,['reports'])
})

test('平级关联双向共享，不影响层级、解锁或掌握状态',()=>{
  const db=sample(), tree=db.maps.talk
  const {status}=require('../../prototypes/SkillTree/nodes/tree')
  const original=structuredClone(db)
  const states=()=>db.skills.map(s=>status(s,db.progress))
  const before=states()
  for(const target of ['chart','axes','excel']) assert.throws(()=>Library.addPeer(tree,'chart',target))
  Library.addPeer(tree,'chart','difference')
  assert.throws(()=>Library.addPeer(tree,'difference','chart'))
  const detail={kind:'对比',reason:'描述趋势和解释差异各需要哪些证据？'}
  Library.describePeer(tree,'difference','chart',detail)
  assert.deepEqual(Library.peer(tree,'chart','difference'),{from:'chart',to:'difference',...detail})
  assert.deepEqual(tree.rows,original.maps.talk.rows)
  assert.deepEqual(db.skills,original.skills)
  assert.deepEqual(db.progress,original.progress)
  assert.deepEqual(states(),before)
  assert.throws(()=>Library.connect(db,'talk','difference','chart'),/平级/)
  Library.removePeer(tree,'difference','chart')
  assert.deepEqual(db,original)
})

test('平级节点改名、复制和删除不会让说明串到其他关联',()=>{
  const db=sample(), tree=db.maps.talk
  Library.addPeer(tree,'caption','question')
  Library.addPeer(tree,'caption','evidence')
  Library.describePeer(tree,'caption','question',{kind:'一起练习',reason:'练习讲图'})
  const caption=db.skills.find(s=>s.id==='caption')
  Library.putNode(db,'talk','caption',{...caption,name:'写图注'})
  Library.duplicate(db,'talk','caption','copy')
  assert.equal(Library.peer(tree,'question','copy'),undefined)
  Library.remove(db,'talk','evidence')
  assert.equal(tree.peers.length,1)
  assert.equal(Library.peer(tree,'question','caption').reason,'练习讲图')
  Library.remove(db,'talk','caption')
  assert.equal(tree.peers,undefined)
})

test('自动整理对齐创建顺序相反的分支，不改变依赖或原有顺序',()=>{
  const rows=[['a','b'],['d','c'],['end']]
  const nodes=[
    {id:'a',requires:[]},{id:'b',requires:[]},
    {id:'d',requires:['b']},{id:'c',requires:['a']},
    {id:'end',requires:['c','d']}
  ]
  const before=structuredClone({rows,nodes})
  const x=Library.columns(rows,nodes)
  assert.equal(x.a,x.c)
  assert.equal(x.b,x.d)
  assert.ok(x.a < x.b)
  assert.equal(x.end,0)
  assert.deepEqual({rows,nodes},before)
})

test('跨层连线给中间层留出空位，普通单链保持垂直',()=>{
  const rows=[['a'],['b'],['c']]
  const nodes=[{id:'a',requires:[]},{id:'b',requires:['a']},{id:'c',requires:['b']}]
  assert.deepEqual(Library.columns(rows,nodes),{a:0,b:0,c:0})
  nodes[2].requires.push('a')
  const x=Library.columns(rows,nodes)
  assert.ok(Math.abs(x.b-(x.a+x.c)/2)>=.4)
})

test('每条学习理由独立保存，改名和调整其他依赖不改变理由', () => {
  const db=sample()
  const chart=()=>db.skills.find(s=>s.id==='chart')
  const other=structuredClone(chart().relations.groups)
  const original=structuredClone(chart().requires)
  const detail={kind:'应用',reason:'用坐标轴的单位说明变化量。'}
  assert.throws(()=>Library.describeRelation(chart(),'excel',detail))
  assert.equal(Library.describeRelation(chart(),'axes',detail),true)
  assert.equal(Library.describeRelation(chart(),'axes',detail),false)
  assert.deepEqual(chart().requires,original)
  Library.putNode(db,'talk','chart',{...chart(),name:'讲图'})
  assert.deepEqual(chart().relations,{axes:detail,groups:other})
  Library.duplicate(db,'talk','chart','chart2')
  assert.equal(db.skills.find(s=>s.id==='chart2').relations,undefined)
  Library.connect(db,'talk','axes','chart',true)
  assert.deepEqual(chart().relations,{groups:other})
  Library.connect(db,'talk','axes','chart')
  assert.equal(chart().relations.axes,undefined)
  Library.remove(db,'talk','groups')
  assert.equal(chart().relations,undefined)
  assert.deepEqual(chart().requires,['axes'])
})

test('旧连线可以单独添加、清空学习说明，示例中每项依赖都有具体理由',()=>{
  const db=sample()
  for (const child of db.skills) {
    for (const from of child.requires) assert.ok(child.relations[from].reason)
  }
  const child=db.skills.find(s=>s.id==='read')
  delete child.relations
  const before=structuredClone(child)
  Library.describeRelation(child,'path',{kind:'',reason:'  用路径找到要读取的文件。  '})
  assert.equal(child.relations.path.reason,'用路径找到要读取的文件。')
  Library.describeRelation(child,'path',{kind:'',reason:' '})
  assert.deepEqual(child,before)
})

test('空树和空节点可连续创建，名称区分，记录可序列化', () => {
  const db=sample()
  for (const id of ['one','two']) Library.putTree(db,id,blank)
  assert.notEqual(db.maps.one.name,db.maps.two.name)
  assert.deepEqual(db.maps.one.rows,[])
  for (const id of ['a','b']) Library.putNode(db,'one',id,blank)
  const nodes=Library.members(JSON.parse(JSON.stringify(db)),'one')
  assert.notEqual(nodes[0].name,nodes[1].name)
  assert.equal(db.maps.one.start,'a')
  assert.equal(nodes[0].estimate,null)
  assert.deepEqual(db.maps.one.rows,[['a','b']])
})

test('跨树按名称和说明查找，改名保持引用和历史', () => {
  const db=sample()
  const previous=structuredClone(db.progress)
  Library.putTree(db,'talk',{name:'科学表达',why:'PPT'})
  const chart=db.skills.find(s=>s.id==='chart')
  Library.putNode(db,'talk','chart',{...chart,name:'幻灯片练习',why:'PPT 图解'})
  assert.equal(Library.search(db,'ppt','all').length,2)
  assert.equal(Library.search(db,'ppt','tree')[0].mapId,'talk')
  assert.equal(Library.search(db,'ppt','node')[0].item.id,'chart')
  assert.equal(Library.search(db,'一句话讲清图表','node').length,0)
  assert.equal(Library.search(db,'幻灯片','node').length,1)
  assert.deepEqual(db.progress,previous)
  assert.deepEqual(db.skills.find(s=>s.id==='caption').requires,['chart'])
})

test('前置变动会重新排列，拒绝循环和跨树依赖且不改动数据', () => {
  const db=sample()
  Library.putNode(db,'talk','chart',{...blank,requires:[]})
  assert.ok(db.maps.talk.rows[0].includes('chart'))
  const previous=structuredClone(db)
  for(const id of ['chart','caption','excel']) {
    assert.throws(()=>Library.putNode(db,'talk','chart',{...blank,requires:[id]}))
    assert.deepEqual(db,previous)
  }
})

test('删节点只清理关联的练习、掌握记录和边，保留后续节点和其他树', () => {
  const db=sample()
  const other=Library.members(db,'office')
  const before=db.progress.entries.filter(e=>e.id!=='chart')
  db.progress.mastered.push('chart')
  Library.remove(db,'talk','chart')
  assert.deepEqual(db.progress.entries,before)
  assert.ok(!db.progress.mastered.includes('chart'))
  assert.ok(!db.maps.talk.rows.flat().includes('chart'))
  assert.ok(db.maps.talk.rows.flat().includes(db.maps.talk.start))
  assert.deepEqual(db.skills.find(s=>s.id==='evidence').requires,['difference'])
  assert.deepEqual(Library.members(db,'office'),other)
})

test('模块可以逐层拆分，子节点的练习、依赖和位置独立',()=>{
  const db=sample(), original=structuredClone(db.progress)
  const before=structuredClone(db.maps.talk.rows)
  const level=Library.addChild(db,'talk','chart','sub','one','选图')
  assert.equal(level,'sub')
  db.maps.sub.positions={one:{x:0,y:0}}
  assert.equal(Library.addChild(db,'talk','chart','unused','two','标注'),'sub')
  assert.equal(db.maps.unused,undefined)
  assert.notDeepEqual(db.maps.sub.positions.one,db.maps.sub.positions.two)
  Library.addChild(db,'sub','one','detail','three','柱状图')
  assert.deepEqual(Library.treePath(db,'detail'),['talk','sub','detail'])
  assert.deepEqual(db.maps.talk.rows,before)
  assert.deepEqual(db.progress,original)
  assert.deepEqual(db.skills.find(s=>s.id==='three').requires,[])
  Library.remove(db,'talk','chart')
  assert.deepEqual(Library.treePath(db,'detail'),['sub','detail'])
  assert.equal(db.maps.sub.rows.flat().length,2)
})

test('子树可以独立或挂接，拒绝循环和重复归属',()=>{
  const db=sample(), original=structuredClone(db)
  assert.throws(()=>Library.attachBranch(db,'python','path','office'))
  assert.throws(()=>Library.attachBranch(db,'talk','chart','talk'))
  assert.throws(()=>Library.attachBranch(db,'talk','chart','python'))
  assert.throws(()=>Library.attachBranch(db,'office','files','talk'))
  assert.deepEqual(db,original)
  Library.detachBranch(db,'python')
  Library.attachBranch(db,'talk','chart','python')
  assert.deepEqual(Library.treePath(db,'python'),['talk','python'])
  assert.equal(db.skills.find(s=>s.id==='files').branch,undefined)
  assert.deepEqual(db.progress,original.progress)
})

test('删树保留独立子树，删除子树时清理原入口，允许删到零棵', () => {
  const db=sample()
  Library.remove(db,'office')
  assert.equal(db.maps.python.parent,undefined)
  assert.ok(db.progress.entries.some(e=>e.id==='read'))
  assert.ok(!db.progress.entries.some(e=>e.id==='excel'))
  Library.remove(db,'python')
  Library.remove(db,'talk')
  assert.deepEqual(db,{maps:{},skills:[],progress:{entries:[],mastered:[]}})
  const second=sample()
  Library.remove(second,'python')
  assert.equal(second.skills.find(s=>s.id==='files').branch,undefined)
})

test('连线与断线只改变同一棵树中的直接关系', () => {
  const db=sample()
  const old=structuredClone(db)
  for(const [from,to] of [['axes','axes'], ['axes','chart'], ['paper','axes'], ['excel','chart']]){
    assert.throws(()=>Library.connect(db,'talk',from,to))
    assert.deepEqual(db,old)
  }
  Library.connect(db,'talk','chart','difference')
  assert.deepEqual(db.skills.find(s=>s.id==='difference').requires,['groups','numbers','chart'])
  Library.connect(db,'talk','chart','difference',true)
  assert.deepEqual(db,old)
})

test('复制节点保留内容，副本不共享前置、子树或练习记录', () => {
  const db=sample()
  const progress=structuredClone(db.progress)
  const original=db.skills.find(s=>s.id==='files')
  Library.duplicate(db,'office','files','copy1')
  Library.duplicate(db,'office','files','copy2')
  const copies=db.skills.filter(s=>s.id.startsWith('copy'))
  assert.equal(copies.length,2)
  assert.notEqual(copies[0].name,copies[1].name)
  for (const copy of copies) {
    assert.equal(copy.icon,original.icon)
    assert.equal(copy.estimate,original.estimate)
    assert.equal(copy.why,original.why)
    assert.equal(copy.branch,undefined)
    assert.deepEqual(copy.requires,[])
    assert.ok(db.maps.office.rows[0].includes(copy.id))
  }
  assert.deepEqual(db.progress,progress)
})

test('子树根引用已有技能，允许向下连线，分离时清理跨层依赖',()=>{
  const db=sample(), size=db.skills.length
  const original=structuredClone(db.skills.find(s=>s.id==='chart'))
  delete original.branch
  Library.putTree(db,'sub',{name:'表达',why:''})
  Library.attachBranch(db,'talk','chart','sub')
  const tree=db.maps.sub
  assert.deepEqual(Library.canvasRows(tree),[['chart']])
  assert.equal(tree.start,'chart')
  assert.equal(db.skills.length,size)
  assert.equal(Library.members(db,'sub').length,0)
  assert.equal(Library.search(db,original.name,'node').length,1)
  Library.putNode(db,'sub','new',{...blank,name:'比较数据'})
  Library.connect(db,'sub','chart','new')
  assert.throws(()=>Library.connect(db,'sub','new','chart'))
  assert.throws(()=>Library.remove(db,'sub','chart'))
  assert.doesNotThrow(()=>Library.columns(Library.canvasRows(tree),Library.canvasMembers(db,'sub')))
  const child=db.skills.find(s=>s.id==='new')
  Library.describeRelation(child,'chart',{kind:'进阶',reason:''})
  Library.detachBranch(db,'sub')
  assert.equal(tree.start,'new')
  assert.deepEqual(child.requires,[])
  assert.equal(child.relations,undefined)
  assert.deepEqual(db.skills.find(s=>s.id==='chart'),original)
})

test('旧的空子树恢复根节点但不选中入口，删除子树保留上层学习记录',()=>{
  const db=sample()
  const before=structuredClone(db)
  delete before.skills.find(s=>s.id==='chart').branch
  db.maps.old={parent:'talk',start:null,rows:[],name:'旧树'}
  db.skills.find(s=>s.id==='chart').branch='old'
  db.mapId='old'
  db.selected=null
  Library.restoreRoots(db)
  assert.equal(db.selected,null)
  assert.equal(db.maps.old.root,'chart')
  assert.deepEqual(db.maps.python,before.maps.python)
  Library.remove(db,'old')
  assert.deepEqual(db.skills,before.skills)
  assert.deepEqual(db.progress,before.progress)
})

test('本层清理只删除孤立占位，保留前后继、平级、子树、内容与所有进度',()=>{
  const db=sample()
  Library.putTree(db,'test',{name:'测试',why:''})
  const tree=db.maps.test
  const ids=['blank','parent','child','left','right','owner','usage','why','estimate',
    'manual','mastered','record','unlocked','named','icon','blank2']
  for (const id of ids) Library.putNode(db,'test',id,blank)
  tree.positions=Object.fromEntries(ids.map((id,x)=>[id,{x,y:0}]))
  const skill=id=>db.skills.find(node=>node.id===id)
  Library.connect(db,'test','parent','child')
  Library.addPeer(tree,'left','right')
  Library.putTree(db,'branch',{name:'子树',why:''})
  Library.attachBranch(db,'test','owner','branch')
  Library.putNode(db,'branch','other',blank)
  skill('usage').usage='场景'
  skill('why').why='用途'
  skill('estimate').estimate=20
  skill('named').name='未命名节点 副本'
  skill('icon').icon='mic'
  db.progress.manualStates={manual:'locked'}
  db.progress.unlocked=['unlocked']
  db.progress.mastered.push('mastered')
  db.progress.entries.push({id:'record',minutes:0,note:'练习笔记'})
  const before=structuredClone(db)
  assert.deepEqual(Library.emptyNodeIds(db,'test'),['blank','blank2'])
  assert.deepEqual(Library.emptyNodeIds(db,'branch'),['other'])
  assert.deepEqual(db,before)
  assert.equal(Library.clearEmptyNodes(db,'test').size,2)
  assert.deepEqual(db.progress,before.progress)
  assert.deepEqual(db.maps.branch,before.maps.branch)
  assert.deepEqual(db.skills,before.skills.filter(n=>!['blank','blank2'].includes(n.id)))
  assert.deepEqual(tree.peers,before.maps.test.peers)
  assert.equal(tree.start,'parent')
  assert.equal(tree.positions.blank,undefined)
  assert.deepEqual(tree.positions.owner,before.maps.test.positions.owner)
  assert.equal(Library.clearEmptyNodes(db,'test').size,0)
  Library.clearEmptyNodes(db,'branch')
  assert.deepEqual(Library.canvasRows(db.maps.branch),[['owner']])
})

test('每层只保存一个核心，共享根可独立设置，分离后清理失效引用',()=>{
  const db=sample(), parent=db.maps.talk
  Library.setCore(parent,'chart')
  Library.addChild(db,'talk','chart','child','goal','子技能')
  const child=db.maps.child
  Library.setCore(child,'chart')
  Library.setCore(parent,'axes')
  assert.equal(child.coreId,'chart')
  assert.equal(parent.coreId,'axes')
  assert.throws(()=>Library.setCore(parent,'goal'),/本层/)
  assert.equal(parent.coreId,'axes')
  Library.detachBranch(db,'child')
  assert.equal(child.coreId,undefined)
  assert.equal(parent.coreId,'axes')
  Library.remove(db,'talk','axes')
  assert.equal(parent.coreId,undefined)
})

test('未命名核心不会被批量清理，复制节点不复制核心身份',()=>{
  const db=sample(), tree=db.maps.talk
  Library.putNode(db,'talk','placeholder',blank)
  Library.setCore(tree,'placeholder')
  Library.duplicate(db,'talk','placeholder','newCopy')
  assert.equal(tree.coreId,'placeholder')
  assert.equal(Library.clearEmptyNodes(db,'talk').size,0)
  Library.setCore(tree,null)
  assert.deepEqual([...Library.clearEmptyNodes(db,'talk')],['placeholder'])
})

test('延伸只创建思维关联，不复制前驱、子树、核心身份与进度',()=>{
  const db=sample(), tree=db.maps.talk
  const original=structuredClone(db)
  Library.extend(db,'talk','evidence','idea')
  Library.extend(db,'talk','idea','example')
  assert.deepEqual(db.skills.find(s=>s.id==='idea').requires,[])
  assert.equal(db.skills.find(s=>s.id==='idea').branch,undefined)
  assert.equal(tree.coreId,'evidence')
  assert.deepEqual(db.progress,original.progress)
  assert.equal(Library.peer(tree,'idea','evidence').extension,true)
  assert.equal(Library.clearEmptyNodes(db,'talk').size,0)
  assert.throws(()=>Library.connect(db,'talk','idea','evidence'),/思维关联/)
  assert.throws(()=>Library.extend(db,'office','idea','invalid'),/本层/)
  assert.throws(()=>Library.extend(db,'talk','idea','example'),/新节点/)
  Library.remove(db,'talk','idea')
  assert.equal(tree.peers,undefined)
  assert.ok(Library.members(db,'talk').some(s=>s.id==='example'))
})

test('上下层可从同一根节点自由延伸，分离只清除已失效的关联',()=>{
  const db=sample()
  Library.addChild(db,'talk','chart','child','first','第一步')
  Library.extend(db,'talk','chart','above')
  Library.extend(db,'child','chart','below')
  Library.extend(db,'child','below','other')
  Library.detachBranch(db,'child')
  assert.equal(db.maps.child.peers.length,1)
  assert.equal(db.maps.child.peers[0].from,'below')
  assert.equal(db.maps.talk.peers[0].to,'above')
  assert.ok(Library.members(db,'child').some(s=>s.id==='below'))
})
