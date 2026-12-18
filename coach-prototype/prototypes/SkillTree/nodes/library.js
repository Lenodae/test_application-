// Tree membership is independent of node names and prerequisite edges.
const Library = (() => {
  function untitled(label, items) {
    const titles = new Set(items.map(item => item.name))
    let name = '未命名' + label
    for (let n = 2; titles.has(name); n++) name = '未命名' + label + ' ' + n
    return name
  }

  function putTree(db, id, {name, why}) {
    const tree = db.maps[id] ?? {rows: [], start: null}
    tree.name = name.trim() || untitled('树', Object.values(db.maps))
    tree.why = why.trim()
    db.maps[id] = tree
  }

  function members(db, mapId) {
    const ids = new Set(db.maps[mapId].rows.flat())
    return db.skills.filter(s => ids.has(s.id))
  }

  // A subtree borrows its owner's identity. Only its own skills belong in rows,
  // so traversing branches, searching and deleting never visit the owner twice.
  function canvasRows(tree) {
    return tree.root ? [[tree.root],...tree.rows] : tree.rows
  }
  // A shared root can be the focus of its parent, its subtree, or both.
  // Store one reference per canvas, never a flag on the shared skill.
  function setCore(tree,id) {
    if (id===null) delete tree.coreId
    else if (canvasRows(tree).some(row=>row.includes(id))) tree.coreId=id
    else throw Error('请在本层选择核心节点')
  }
  function canvasMembers(db,mapId) {
    const own=members(db,mapId), root=db.maps[mapId].root
    if (!root) return own
    // The owner's own prerequisites are drawn on its parent canvas only.
    return [{...db.skills.find(s=>s.id===root),requires:[]},...own]
  }
  function rootIfEmpty(tree,id) {
    if (!tree.rows.length) tree.start=tree.root=id
  }
  function restoreRoots(db) {
    for (const skill of db.skills) {
      const tree=db.maps[skill.branch]
      if (tree?.parent) rootIfEmpty(tree,skill.id)
    }
  }

  // Containment is independent of prerequisite edges within each module.
  function treePath(db,id) {
    const path=[]
    while (db.maps[id] && !path.includes(id)) {
      path.push(id)
      id=db.maps[id].parent
    }
    return path.reverse()
  }

  function attachBranch(db,mapId,ownerId,branchId) {
    const owner=members(db,mapId).find(s=>s.id===ownerId)
    const branch=db.maps[branchId]
    if (!owner || !branch) throw Error('找不到节点或子树')
    if (owner.branch || branch.parent) throw Error('此节点或子树已经关联')
    if (treePath(db,mapId).includes(branchId)) throw Error('不能把当前树或上层树放入自身内部')
    owner.branch=branchId
    branch.parent=mapId
    rootIfEmpty(branch,ownerId)
  }

  function detachBranch(db,branchId) {
    const owner=db.skills.find(s=>s.branch===branchId)
    if (!owner) return
    delete owner.branch
    const tree=db.maps[branchId]
    delete tree.parent
    if (tree.root) {
      const nodes=members(db,branchId)
      for (const node of nodes) {
        node.requires=node.requires.filter(id=>id!==tree.root)
        pruneRelations(node)
      }
      if (tree.positions) delete tree.positions[tree.root]
      if (tree.coreId===tree.root) delete tree.coreId
      unlinkPeers(tree,tree.root)
      delete tree.root
      tree.rows=layout(nodes)
      tree.start=tree.rows[0]?.[0] ?? null
    }
  }

  function addChild(db,mapId,ownerId,newTreeId,childId,name) {
    const owner=members(db,mapId).find(s=>s.id===ownerId)
    if (!owner || db.skills.some(s=>s.id===childId)) throw Error('请重新选择节点')
    if (!owner.branch) {
      if (db.maps[newTreeId]) throw Error('子树已存在')
      putTree(db,newTreeId,{name:owner.name,why:''})
      attachBranch(db,mapId,ownerId,newTreeId)
    }
    putNode(db,owner.branch,childId,{name,why:'',estimate:null,requires:[]})
    const positions=db.maps[owner.branch].positions
    if (positions) {
      const used=Object.values(positions)
      positions[childId]={x:used.length?Math.max(...used.map(p=>p.x))+190:0,y:0}
    }
    return owner.branch
  }

  // Preserve both paragraphs when an older node has a separate lab explanation.
  function mergeDescriptions(skills) {
    for (const skill of skills) {
      if (!('usage' in skill)) continue
      const parts=[skill.why?.trim(),skill.usage?.trim()].filter(Boolean)
      skill.why=[...new Set(parts)].join('\n\n')
      delete skill.usage
    }
  }

  // Assign each node to the first row after all of its prerequisites.
  function layout(nodes,root) {
    const rows = []
    let pending = nodes
    const seen = new Set(root?[root]:[])
    while (pending.length) {
      const row = pending.filter(s => s.requires.every(id => seen.has(id)))
      if (!row.length) throw new Error('前置节点不能构成循环，也不能来自其他树。')
      rows.push(row.map(s => s.id))
      row.forEach(s => seen.add(s.id))
      pending = pending.filter(s => !seen.has(s.id))
    }
    return rows
  }

  // Order each layer by the average position of the skills it connects to.
  // Work on a copy so arranging a view never changes the prerequisite lists.
  function columns(rows,nodes) {
    const layers=rows.map(row=>row.slice())
    const parents=new Map(nodes.map(s=>[s.id,s.requires]))
    const children=new Map(nodes.map(s=>[s.id,[]]))
    const depth={}, x={}
    layers.forEach((row,i)=>row.forEach((id,j)=>{
      depth[id]=i
      x[id]=j-(row.length-1)/2
      for (const parent of parents.get(id)) children.get(parent).push(id)
    }))
    function order(row,neighbors) {
      const center=id=>{
        const ids=neighbors.get(id)
        return ids.length ? ids.reduce((sum,key)=>sum+x[key],0)/ids.length : x[id]
      }
      row.sort((a,b)=>center(a)-center(b))
      row.forEach((id,j)=>x[id]=j-(row.length-1)/2)
    }
    for (const row of layers) order(row,parents)
    for (let i=layers.length-2;i>=0;i--) order(layers[i],children)

    // Leave space where a direct link skips over an intermediate layer.
    const crossings=layers.map(()=>[])
    for (const {id,requires} of nodes) {
      for (const parent of requires) {
        const start=depth[parent], end=depth[id]
        for (let i=start+1;i<end;i++) {
          crossings[i].push(x[parent]+(x[id]-x[parent])*(i-start)/(end-start))
        }
      }
    }
    layers.forEach((row,i)=>{
      if (!crossings[i].length) return
      for (let j=0;j<row.length;j++) {
        const id=row[j]
        if (j) x[id]=Math.max(x[id],x[row[j-1]]+1)
        while (crossings[i].some(col=>Math.abs(x[id]-col)<.4)) x[id]+=.5
      }
    })
    return x
  }

  // A skill can build on several others for different reasons.
  function describeRelation(child, from, {kind, reason}) {
    if (!child.requires.includes(from)) throw new Error('请先连接这两个技能')
    kind=kind.trim()
    reason=reason.trim()
    const old=child.relations?.[from]
    if ((old?.kind || '')===kind && (old?.reason || '')===reason) return false
    if (kind || reason) {
      child.relations ??= {}
      child.relations[from]={kind,reason}
    } else {
      delete child.relations[from]
      if (!Object.keys(child.relations).length) delete child.relations
    }
    return true
  }

  function pruneRelations(skill) {
    if (!skill.relations) return
    skill.relations=Object.fromEntries(Object.entries(skill.relations).filter(([from])=>skill.requires.includes(from)))
    if (!Object.keys(skill.relations).length) delete skill.relations
  }

  // Both kinds of association are readable from either end. Only a learning
  // dependency belongs in requires. An extension remembers its origin for layout.
  function peer(tree,a,b) {
    return tree.peers?.find(p=>(p.from===a && p.to===b) || (p.from===b && p.to===a))
  }
  function sameLevel(tree,id) {
    return tree.rows.find(row=>row.includes(id))?.filter(other=>other!==id) || []
  }
  function addPeer(tree,from,to) {
    if (!sameLevel(tree,from).includes(to)) throw new Error('请选择同一层的另一项技能')
    if (peer(tree,from,to)) throw new Error('这两个技能已有平级关联')
    tree.peers ??= []
    tree.peers.push({from,to,kind:'',reason:''})
  }
  function extend(db,mapId,from,to) {
    const tree=db.maps[mapId]
    if (!canvasRows(tree).some(row=>row.includes(from)) || db.skills.some(s=>s.id===to)) {
      throw Error('请从本层节点延伸到新节点')
    }
    putNode(db,mapId,to,{name:'',why:'',estimate:null,requires:[]})
    tree.peers ??= []
    tree.peers.push({from,to,extension:true,kind:'',reason:''})
  }
  function unlinkPeers(tree,id) {
    if (!tree.peers) return
    tree.peers=tree.peers.filter(p=>p.from!==id && p.to!==id)
    if (!tree.peers.length) delete tree.peers
  }
  function removePeer(tree,a,b) {
    const pair=peer(tree,a,b)
    if (!pair) return
    tree.peers.splice(tree.peers.indexOf(pair),1)
    if (!tree.peers.length) delete tree.peers
  }
  function describePeer(tree,a,b,{kind,reason}) {
    const pair=peer(tree,a,b)
    if (!pair) throw new Error('请先关联这两项技能')
    kind=kind.trim()
    reason=reason.trim()
    if (kind===pair.kind && reason===pair.reason) return false
    Object.assign(pair,{kind,reason})
    return true
  }

  function putNode(db, mapId, id, {name, why, estimate, requires}) {
    const tree = db.maps[mapId]
    if (tree.root===id) throw Error('请在上层调整根节点的前驱')
    const nodes = members(db, mapId)
    const index = nodes.findIndex(s => s.id === id)
    const node = {
      ...(nodes[index] || {id, icon:'spark'}),
      name: name.trim() || untitled('节点', nodes),
      why: why.trim(), estimate, requires
    }
    nodes[index < 0 ? nodes.length : index] = node
    // Validate before changing any persisted data.
    const rows = layout(nodes,tree.root)
    for (const parent of requires) {
      const pair=peer(tree,id,parent)
      if (pair) throw new Error('请先断开这两项技能的'+(pair.extension?'思维关联':'平级关联')+'，再设置先后顺序')
    }
    pruneRelations(node)
    if (index < 0) db.skills.push(node)
    else db.skills[db.skills.findIndex(s => s.id === id)] = node
    tree.rows = rows
    tree.start ??= id
  }

  function duplicate(db, mapId, sourceId, newId) {
    const nodes = members(db, mapId)
    const source = nodes.find(node => node.id === sourceId)
    const names = new Set(nodes.map(node => node.name))
    for (let i = 1; ; i++) {
      const suffix = i === 1 ? ' 副本' : ' 副本 ' + i
      const name = source.name.slice(0, 60 - suffix.length) + suffix
      if (names.has(name)) continue
      // Exclude links, child trees and practice history from an independent copy.
      putNode(db, mapId, newId, {name, why:source.why, estimate:source.estimate, requires:[]})
      const copy=db.skills.find(node => node.id === newId)
      copy.icon = source.icon
      return
    }
  }

  function connect(db, mapId, from, to, removeEdge=false) {
    if (db.maps[mapId].root===to) throw Error('请在上层调整根节点的前驱')
    const nodes = canvasMembers(db, mapId)
    const child = nodes.find(s => s.id === to)
    if (!child || !nodes.some(s => s.id === from)) throw new Error('只能连接同一棵树的节点')
    if (from === to) throw new Error('不能连接自己')
    if (!removeEdge && child.requires.includes(from)) throw new Error('这两个节点已经连接')
    const requires = removeEdge ? child.requires.filter(id => id !== from) : [...child.requires, from]
    putNode(db, mapId, to, {...child, requires})
  }

  // A placeholder can carry structure or progress even if it still has its
  // generated name. Check both ends of every link, including shared roots.
  function emptyNodeIds(db,mapId) {
    const {progress}=db
    const used=new Set([...progress.mastered,...(progress.unlocked || []),
      ...Object.keys(progress.manualStates || {}),...progress.entries.map(e=>e.id)])
    for (const tree of Object.values(db.maps)) {
      if (tree.root) used.add(tree.root)
      if (tree.coreId) used.add(tree.coreId)
      for (const {from,to} of tree.peers || []) {
        used.add(from)
        used.add(to)
      }
    }
    for (const node of db.skills) {
      for (const parent of node.requires) used.add(parent)
    }
    return members(db,mapId).filter(node=>
      /^未命名节点(?: [1-9]\d*)?$/.test(node.name) && !used.has(node.id) &&
      !node.requires.length && !node.branch && !Object.keys(node.relations || {}).length &&
      !node.why?.trim() && !node.usage?.trim() && node.estimate==null &&
      (!node.icon || node.icon==='spark')
    ).map(node=>node.id)
  }

  function clearEmptyNodes(db,mapId) {
    const ids=new Set(emptyNodeIds(db,mapId))
    if (!ids.size) return ids
    const tree=db.maps[mapId]
    // No links touch these nodes. Preserve row order and manual coordinates.
    tree.rows=tree.rows.map(row=>row.filter(id=>!ids.has(id))).filter(row=>row.length)
    if (ids.has(tree.start)) tree.start=tree.root || tree.rows[0]?.[0] || null
    for (const id of ids) delete tree.positions?.[id]
    for (let i=db.skills.length-1;i>=0;i--) {
      if (ids.has(db.skills[i].id)) db.skills.splice(i,1)
    }
    return ids
  }

  function remove(db, mapId, nodeId) {
    const tree = db.maps[mapId]
    if (nodeId && tree.root===nodeId) throw Error('请在上层删除根节点')
    const removed = new Set(nodeId ? [nodeId] : tree.rows.flat())
    const {skills, maps, progress} = db
    // A linked subtree has its own identity. Keep it as a standalone tree.
    for (const skill of skills) {
      if (removed.has(skill.id) && skill.branch) detachBranch(db,skill.branch)
      if (!nodeId && skill.branch === mapId) delete skill.branch
      skill.requires = skill.requires.filter(id => !removed.has(id))
      pruneRelations(skill)
    }
    for (let i = skills.length - 1; i >= 0; i--) {
      if (removed.has(skills[i].id)) skills.splice(i, 1)
    }
    progress.entries = progress.entries.filter(e => !removed.has(e.id))
    progress.mastered = progress.mastered.filter(id => !removed.has(id))
    if (progress.unlocked) progress.unlocked = progress.unlocked.filter(id => !removed.has(id))
    for (const id of removed) delete progress.manualStates?.[id]
    if (!nodeId) delete maps[mapId]
    else {
      unlinkPeers(tree,nodeId)
      if (tree.positions) delete tree.positions[nodeId]
      if (tree.coreId===nodeId) delete tree.coreId
      tree.rows = layout(members(db, mapId),tree.root)
      if (tree.start === nodeId) tree.start = tree.rows[0]?.[0] ?? null
    }
  }

  function search(db, query, type) {
    const term = query.trim().toLowerCase()
    const matches = item => [item.name, item.why || ''].some(s => s.toLowerCase().includes(term))
    const results = []
    for (const [id, tree] of Object.entries(db.maps)) {
      if (type !== 'node' && matches(tree)) results.push({mapId:id, item:tree})
      if (type !== 'tree') {
        for (const node of members(db,id)) {
          if (matches(node)) results.push({mapId:id, item:node})
        }
      }
    }
    return results
  }
  return {putTree, putNode, members, canvasRows, canvasMembers, setCore, restoreRoots, treePath, attachBranch, detachBranch, addChild,
    mergeDescriptions, columns, duplicate, connect, describeRelation, remove, emptyNodeIds, clearEmptyNodes, search,
    peer, sameLevel, extend, addPeer, removePeer, describePeer}
})()
if (typeof module !== 'undefined') module.exports = Library
