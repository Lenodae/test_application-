// Positions use the center of the canvas as origin, independent of pan and zoom.
let points = {}, gesture = null, drawnWidth, drawnHeight
function world(event) {
  const rect = viewport.getBoundingClientRect()
  return {x:(event.clientX-rect.left-rect.width/2-dx)/zoom,
          y:(event.clientY-rect.top-rect.height/2-dy)/zoom}
}
function positions() {
  return Object.fromEntries(Object.entries(points).map(([id,{x,y,shift=0}])=>[id,{x,y:y-shift}]))
}
function transform() {
  const w = viewport.clientWidth, h = viewport.clientHeight
  const xs = Object.values(points).map(p=>p.x*zoom)
  const ys = Object.values(points).map(p=>p.y*zoom)
  if (points[selected]?.outlineBottom!=null) ys.push(points[selected].outlineBottom*zoom)
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v))
  dx = clamp(dx, -Math.max(w*.25,...xs), Math.max(w*.25,...xs.map(x=>-x)))
  dy = clamp(dy, -Math.max(h*.25,...ys), Math.max(h*.25,...ys.map(y=>-y)))
  $('scene').style.transform = `translate(${dx}px, ${dy}px) scale(${zoom})`
  $('scale').textContent = Math.round(100*zoom)+'%'
  $('out').disabled = zoom <= .3
  $('in').disabled = zoom >= 2
}
function fit() {
  const xs = Object.values(points).map(p=>p.x), ys = Object.values(points).map(p=>p.y)
  const owner=points[selected]
  if (owner?.outlineBottom!=null) {
    xs.push(owner.x-80,owner.x+80)
    ys.push(owner.outlineBottom)
  }
  dx = dy = 0
  zoom = 1
  if (xs.length) {
    const left=Math.min(...xs), right=Math.max(...xs), top=Math.min(...ys), bottom=Math.max(...ys)
    zoom = Math.max(.3,Math.min(1,(viewport.clientWidth-32)/(right-left+200),
      (viewport.clientHeight-130)/(bottom-top+130)))
    dx = -(left+right)*zoom/2
    dy = 12-(top+bottom)*zoom/2
  }
  transform()
}
function changeZoom(delta) {
  zoom = Math.min(2,Math.max(.3,Math.round((zoom+delta)*10)/10))
  transform()
  rememberStartView()
}
function associationName(pair) {
  return pair.extension?'思维关联':'平级关联'
}
function relationLabel(skill) {
  const current=byId(selected)
  if (!current) return ''
  const peer=Library.peer(maps[mapId],selected,skill.id)
  if (peer) return peer.kind || associationName(peer)
  const before=current.requires.includes(skill.id)
  if (!before && !skill.requires.includes(selected)) return ''
  const detail=before ? current.relations?.[skill.id] : skill.relations?.[selected]
  return [before?'前驱':'后继',detail?.kind].filter(Boolean).join(' · ')
}
// Lay out the learning graph first. An idea with no learning edges stays
// beside its source, including when the source is a shared root or another idea.
function arrangedPositions(tree,rows,spread,pitch) {
  const skills=Library.canvasMembers(db,mapId)
  const linked=new Set(skills.flatMap(s=>s.requires.length?[s.id,...s.requires]:[]))
  const extensions=(tree.peers || []).filter(p=>p.extension && !linked.has(p.to))
  const floating=new Set(extensions.map(p=>p.to))
  const main=rows.map(row=>row.filter(id=>!floating.has(id))).filter(row=>row.length)
  const columns=Library.columns(main,skills.filter(s=>!floating.has(s.id)))
  const occupied={}
  main.forEach((row,i)=>row.forEach(id=>{
    occupied[id]={x:columns[id]*spread,y:6+(i-(main.length-1)/2)*pitch}
  }))
  // Extension targets are always new nodes, so creation order is topological.
  for (const {from,to} of extensions) occupied[to]=extensionPlace(occupied[from],occupied)
  return occupied
}
function drawMap() {
  $('nodes').querySelector('.quickName')?.blur()
  const tree = maps[mapId]
  const rows = tree ? Library.canvasRows(tree) : []
  const w = viewport.clientWidth, h = viewport.clientHeight
  drawnWidth=w
  drawnHeight=h
  const spread = Math.min(286,Math.max(184,Math.min(w*.26,w/Math.max(1,...rows.map(r=>r.length)))))
  const pitch = Math.min(204,Math.max(148,(h-308)/Math.max(1,rows.length-1)))
  const layout=tree && (tree.positions || arrangedPositions(tree,rows,spread,pitch))
  const size = Math.min(66,pitch*.4)
  const font = Math.min(15,Math.max(13,pitch*.1))
  points = {}
  const nodes = []
  rows.forEach((row,i)=>row.forEach((id,j)=>{
    const skill=byId(id), state=statusOf(id)
    const pos = layout[id] || {x:(j-(row.length-1)/2)*spread,y:6+(i-(rows.length-1)/2)*pitch}
    const isCore=id===tree.coreId
    const d = Math.round(size)*(isCore?1.3:1)
    points[id]={...pos,r:d/2}
    const badge={done:'check',locked:'lock'}[state]
    const name=escapeText(skill.name)
    const role=relationLabel(skill)
    nodes.push(`<div class="point ${id===selected?'current':''} ${id===tree.root?'branchRoot':''}" data-id="${id}"
      style="left:calc(50% + ${pos.x}px);top:calc(50% + ${pos.y}px);--size:${d}px;--label:${font}px;--space:${Math.min(168,spread-15)}px">
      <button class="node ${state}" data-select="${id}" ${isCore?'data-core-node aria-description="本层核心" title="本层核心"':''} aria-haspopup="menu" aria-label="${name}，${states[state]}${role?'，'+escapeText(role):''}" aria-pressed="${id===selected}">
        <span class="orb">${icon(skill.icon)}${badge?`<span class="badge">${icon(badge,13)}</span>`:''}</span>
        ${role?`<span class="relation${Library.peer(tree,selected,id)?' peerTag':''}">${escapeText(role)}</span>`:''}
        <span class="label" title="${name}">${name}</span>
      </button>
      ${Branches.badge(skill)}
      <button class="handle before" data-port="before" aria-label="添加前驱" title="点击添加前驱，拖到已有节点建立连接">${icon('plus',16)}</button>
      <button class="handle after" data-port="after" aria-label="添加后继" title="点击添加后继，拖到已有节点建立连接">${icon('plus',16)}</button>
      <button class="handle peer" data-port="peer" aria-label="关联平级技能" title="拖到同层节点建立平级关联，或点击选择">↔</button>
    </div>`)
  }))
  $('nodes').innerHTML=nodes.join('')
  for (const point of $('nodes').children) {
    points[point.dataset.id].labelWidth=point.querySelector('.label').offsetWidth
  }
  Branches.mount()
  drawEdges()
  if (NodeSelection.active) NodeSelection.paint()
  transform()
}

// Trim a straight segment around each circle, its handles and its name.
function pathBetween(a,b) {
  // Keep the direction marker outside the expanded group.
  if (a.outlineBottom!=null && b.y>a.outlineBottom) a={x:a.x,y:a.outlineBottom}
  if (b.outlineBottom!=null && a.y>b.outlineBottom) b={x:b.x,y:b.outlineBottom}
  const x=b.x-a.x, y=b.y-a.y
  const length=Math.hypot(x,y)
  if (!length) return ''
  const ux=x/length, uy=y/length
  function inset(p,vertical) {
    if (!p.r) return 0
    const width=p.labelWidth/2+5
    if (vertical>0 && Math.abs(ux)*(p.r+18)<width*vertical) {
      return Math.min((p.r+46)/vertical,width/Math.abs(ux))
    }
    return p.r+(Math.abs(ux)<.35?19:8)
  }
  let start=inset(a,uy), end=length-inset(b,-uy)
  // Older hand-placed nodes can be closer together than the new row spacing.
  if (end-start<14 && a.r && b.r) {
    if (uy>0) end=length-b.r-5
    else start=a.r+5
  }
  if (end<=start) return ''
  const at=d=>[a.x+d*ux,a.y+d*uy]
  // A collinear midpoint gives the direction marker a stable anchor.
  return `M${at(start)} L${at((start+end)/2)} L${at(end)}`
}
function edgeState(from) {
  return statusOf(from)==='done'?'实线表示前驱已掌握':'虚线表示前驱尚未掌握'
}
function edgeSummary(from,to) {
  const detail=Library.peer(maps[mapId],from,to) || byId(to).relations?.[from]
  return [detail?.kind,detail?.reason].filter(Boolean).join(' · ')
}
function edgeTitle(from,to) {
  const pair=Library.peer(maps[mapId],from,to)
  if (pair) {
    return [byId(from).name+(pair.extension?' — ':' ↔ ')+byId(to).name,edgeSummary(from,to),associationName(pair)+'，不影响解锁'].filter(Boolean).join(' · ')
  }
  return [byId(from).name+' → '+byId(to).name,edgeSummary(from,to),edgeState(from),'单击查看关系'].filter(Boolean).join(' · ')
}
function drawEdges() {
  closeEdgeInfo()
  const paths=[]
  $('links').setAttribute('viewBox',[-viewport.clientWidth/2,-viewport.clientHeight/2,viewport.clientWidth,viewport.clientHeight].join(' '))
  function draw(from,to,peer) {
    const path=pathBetween(points[from],points[to])
    const live=!peer && statusOf(from)==='done'
    const focus=selected===to||selected===from ? (live?'focus':'goal') : ''
    paths.push(`<g class="edge${peer?' peerEdge':''}${peer?.extension?' extensionEdge':''}" data-from="${from}" data-to="${to}" tabindex="0" role="button" aria-haspopup="dialog">
      <title>${escapeText(edgeTitle(from,to))}</title>
      <path class="wire ${live?'live':''} ${focus}" marker-mid="${peer?.extension?'none':peer?'url(#peerDirection)':'url(#direction)'}" d="${path}"/>
      <path class="hit" d="${path}"/>
    </g>`)
  }
  for(const id of Object.keys(points)) {
    if (id===maps[mapId].root) continue
    for(const parent of byId(id).requires) draw(parent,id)
  }
  for(const pair of maps[mapId]?.peers || []) draw(pair.from,pair.to,pair)
  $('edges').innerHTML=paths.join('')
}

// The learning rationale belongs to this pair of skills, independent of mastery.
let inspectedEdge=null
function chooseKind(kind) {
  for (const button of $('edgeKinds').children) {
    button.setAttribute('aria-pressed',String(button.textContent===kind))
  }
  const prompts={
    '基础':'下一步需要用到哪项基础知识？',
    '进阶':'学会前一步后，下一步增加了什么难度？',
    '应用':'把前一步学到的方法用在哪个实际任务里？',
    '组合':'这项技能要和哪些能力一起使用？各自负责什么？',
    '互补':'两项技能各自补足了对方的什么？',
    '对比':'它们的区别是什么？分别适合什么场景？',
    '一起练习':'设计一个能同时练到这两项技能的任务。',
    '联想':'从这个节点想到了什么？',
    '举例':'这个例子说明了什么？',
    '问题':'接下来想弄清什么？'
  }
  $('edgeReason').placeholder=prompts[kind] || (inspectedEdge.classList.contains('peerEdge')
    ? '写下它们的联系，不影响解锁。' : '写下前一步的哪项能力会在下一步用到。')
}
function saveRelation(edge) {
  const {from,to}=edge.dataset
  const kind=$('edgeKinds').querySelector('[aria-pressed=true]')?.textContent || ''
  const detail={kind,reason:$('edgeReason').value}
  const peer=edge.classList.contains('peerEdge')
  const changed=peer ? Library.describePeer(maps[mapId],from,to,detail) : Library.describeRelation(byId(to),from,detail)
  if (!changed) return
  // Updating in place preserves the target of an outside click.
  edge.querySelector('title').textContent=edgeTitle(from,to)
  const neighbor=from===selected ? to : to===selected ? from : null
  if (neighbor) {
    const node=viewport.querySelector(`.node[data-select="${neighbor}"]`)
    const role=relationLabel(byId(neighbor))
    node.querySelector('.relation').textContent=role
    if (peer) panel.querySelector(`[data-peer="${neighbor}"] small`).textContent=role
    node.setAttribute('aria-label',[byId(neighbor).name,states[statusOf(neighbor)],role].join('，'))
  }
  save('',true,false)
}
function closeEdgeInfo({restoreFocus=false,commit=false}={}) {
  if (!inspectedEdge) return
  const edge=inspectedEdge
  if (commit) saveRelation(edge)
  inspectedEdge=null
  edge.classList.remove('inspected')
  $('edgeInfo').hidden=true
  if (restoreFocus) edge.focus({preventScroll:true})
}
function inspectEdge(edge,x,y) {
  closeEdgeInfo()
  inspectedEdge=edge
  edge.classList.add('inspected')
  const {from,to}=edge.dataset
  $('edgeFrom').textContent=byId(from).name
  $('edgeTo').textContent=byId(to).name
  const peer=Library.peer(maps[mapId],from,to)
  const detail=peer || byId(to).relations?.[from]
  $('edgeHeading').textContent=peer?associationName(peer):'技能衔接'
  $('edgeArrow').textContent=peer?.extension?'—':peer?'↔':'→'
  $('edgeQuestion').textContent=peer?.extension?'这两个想法有什么联系？':peer?'这两项技能有什么联系？':'为什么接着学这项？'
  const kinds=peer?.extension?['联想','举例','问题']:peer?['互补','对比','一起练习']:['基础','进阶','应用','组合']
  $('edgeKinds').innerHTML=kinds.map(label=>`<button>${label}</button>`).join('')
  chooseKind(detail?.kind)
  $('edgeReason').value=detail?.reason || ''
  const card=$('edgeInfo')
  card.classList.toggle('peerInfo',!!peer)
  card.hidden=false
  // Leave the pointer clear on a double click.
  const bounds=edge.getBoundingClientRect()
  const left=x-18-card.offsetWidth, right=x+18
  const useLeft=left>=8 && (x<=bounds.left+bounds.width/2 || right+card.offsetWidth>innerWidth-8)
  let cardX=useLeft?left:right, cardY=y-32
  if (peer) {
    // Keep the names at both ends of a horizontal link readable.
    const below=bounds.bottom+84, above=bounds.top-62-card.offsetHeight
    if (below+card.offsetHeight<=innerHeight-8 || above>=8) {
      cardX=x-card.offsetWidth/2
      cardY=below+card.offsetHeight<=innerHeight-8 ? below : above
    } else if (bounds.right+card.offsetWidth+90<=innerWidth) {
      cardX=bounds.right+82
    } else if (bounds.left>=card.offsetWidth+90) {
      cardX=bounds.left-82-card.offsetWidth
    }
  }
  card.style.left=Math.max(8,Math.min(cardX,innerWidth-card.offsetWidth-8))+'px'
  card.style.top=Math.max(8,Math.min(cardY,innerHeight-card.offsetHeight-8))+'px'
  $('closeEdge').focus({preventScroll:true})
}

function extensionPlace({x,y},occupied) {
  const slots=[[1,0],[-1,0],[1,1],[1,-1],[-1,1],[-1,-1],[0,1],[0,-1]]
  for (let distance=1; ;distance++) {
    for (const [dx,dy] of slots) {
      const pos={x:x+dx*distance*204,y:y+dy*distance*166}
      if (placeIsFree(pos,occupied)) return pos
    }
  }
}
function placeIsFree(pos,occupied,ignore) {
  return Object.entries(occupied).every(([id,p]) =>
    id===ignore || Math.abs(p.x-pos.x)>=148 || Math.abs(p.y-pos.y)>=132)
}
// Keep manually placed nodes where they are as dependencies change.
function freePlace(place, ignore, occupied=points) {
  const clear = pos => placeIsFree(pos,occupied,ignore)
  if (clear(place)) return place
  for(let distance=1; ;distance++) {
    for (const [x,y] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]) {
      const pos={x:place.x+distance*x*170, y:place.y+distance*y*156}
      if (clear(pos)) return pos
    }
  }
}
// An unconnected node stays in memory until its first edit or explicit Enter.
// putNode replaces rows and positions, so cancelling can restore the old layout.
let draft=null
function discardDraft() {
  // The right-click menu can run on pointerdown before the name field blurs.
  if (draft) document.querySelector('.quickName')?.blur()
  if (!draft || !Library.emptyNodeIds(db,draft.mapId).includes(draft.id)) return false
  const tree=maps[draft.mapId]
  const index=skills.findIndex(skill=>skill.id===draft.id)
  skills.splice(index,1)
  tree.rows=draft.rows
  tree.start=draft.start
  if (draft.positions) tree.positions=draft.positions
  else delete tree.positions
  if (selected===draft.id) selected=null
  draft=null
  return true
}
function quickAdd(origin, port, place) {
  if (!maps[mapId]) return
  if (draft && draft.id!==origin && discardDraft()) render()
  Branches.collapse()
  const id='node-'+crypto.randomUUID()
  const source=points[origin]
  const offset=port==='before'?-170:170
  if (place && panel.hidden) {
    // Keep the drop point in place when the inspector first opens.
    const oldWidth=viewport.clientWidth
    panel.hidden=false
    place.x+=(oldWidth-viewport.clientWidth)/(2*zoom)
  }
  const pos=port==='extend'?extensionPlace(source,points):
    freePlace(place || (source ? {x:source.x,y:source.y+offset} : {x:-dx/zoom,y:-dy/zoom}))
  if (!origin) {
    const tree=maps[mapId]
    draft={id,mapId,rows:tree.rows,start:tree.start,positions:tree.positions}
  }
  if (port==='extend') {
    Library.extend(db,mapId,origin,id)
  } else if (port==='copy') {
    Library.duplicate(db,mapId,origin,id)
  } else {
    Library.putNode(db,mapId,id,{name:'',why:'',estimate:null,requires:origin && port==='after'?[origin]:[]})
    if (origin && port==='before') Library.connect(db,mapId,id,origin)
  }
  maps[mapId].positions={...positions(),[id]:pos}
  selected=id
  panel.scrollTop=0
  if (origin) save(port==='copy'?'已创建独立副本':'')
  else render()
  reveal()
  if (port!=='copy') inlineName(id,{creating:true})
}
function inlineName(id,{inspector=false,creating=false}={}) {
  document.querySelector('.quickName')?.blur()
  const item=byId(id)
  const point=document.querySelector('.point.current')
  const label=point.querySelector('.label')
  const title=$('renameNode')
  const original=inspector ? title : label
  const input=document.createElement('input')
  input.className='quickName'
  input.setAttribute('aria-label','节点名称')
  input.autocomplete='off'
  input.maxLength=60
  const pending=draft?.id===id
  let confirmed=false
  input.value=pending?'':item.name
  if (pending) input.placeholder='输入名称，回车保留'
  original.style.visibility='hidden'
  const container=inspector ? title.parentElement : point
  container.append(input)
  input.focus({preventScroll:true})
  input.select()
  input.onkeydown=event=>{
    if(event.isComposing || event.keyCode===229) return
    if(!['Enter','Escape'].includes(event.key)) return
    event.preventDefault()
    confirmed=event.key==='Enter'
    if (!confirmed) input.value=pending?'':item.name
    input.blur()
    if (!confirmed && pending) return clearSelection()
    if(inspector) title.focus({preventScroll:true})
  }
  input.onblur=()=>{
    input.remove()
    original.style.visibility=''
    if(!point.isConnected || byId(id)!==item) return
    const name=input.value.trim()
    if (!name || name===item.name) {
      if (pending && (confirmed || name)) save('',true,false)
      return
    }
    item.name=name
    // Keep the next click's target alive while focus leaves the field.
    label.title=label.textContent=title.textContent=name
    points[id].labelWidth=label.offsetWidth
    point.querySelector('.node').setAttribute('aria-label',item.name+'，'+states[statusOf(id)])
    for (const edge of $('edges').querySelectorAll('.edge')) {
      const {from,to}=edge.dataset
      if (from!==id && to!==id) continue
      edge.querySelector('title').textContent=edgeTitle(from,to)
      const path=pathBetween(points[from],points[to])
      for(const line of edge.querySelectorAll('path')) line.setAttribute('d',path)
    }
    // Naming a newly created node is part of the same undo step.
    save('',pending || !creating,false)
  }
}

function link(from,to,remove=false) {
  try {
    Library.connect(db,mapId,from,to,remove)
    maps[mapId].positions=positions()
    selected=to
    save(remove?'已断开连线 · 可撤销':byId(from).name+' → '+byId(to).name)
    reveal()
  } catch(error) {
    notify(error.message)
  }
}
function openPeer(from,to) {
  const tree=maps[mapId]
  if (!Library.peer(tree,from,to)) {
    try { Library.addPeer(tree,from,to) }
    catch (error) { return notify(error.message) }
    selected=from
    save('')
  }
  const pair=Library.peer(tree,from,to)
  const edge=viewport.querySelector(`.peerEdge[data-from="${pair.from}"][data-to="${pair.to}"]`)
  const rect=edge.getBoundingClientRect()
  inspectEdge(edge,rect.left+rect.width/2,rect.top+rect.height/2)
}
function choosePeer(from) {
  const tree=maps[mapId]
  const peers=Library.sameLevel(tree,from)
  if (!peers.length) return notify('这一层只有一项技能，暂时没有可关联的对象')
  modal('关联平级技能',`<p>与「${escapeText(byId(from).name)}」建立双向关联，不影响解锁。</p>
    ${peers.map(to=>{
      const pair=Library.peer(tree,from,to)
      return `<button class="row peerRow" data-peer="${to}">${escapeText(byId(to).name)}<small>${pair?escapeText(pair.kind || associationName(pair)):'关联'}</small></button>`
    }).join('')}`)
  for (const button of dialog.querySelectorAll('[data-peer]')) {
    button.onclick=()=>{
      dialog.close()
      openPeer(from,button.dataset.peer)
    }
  }
}
function dropTarget(event) {
  const el=document.elementFromPoint(event.clientX,event.clientY)
  if (!viewport.contains(el)) return null
  return el.closest('.point')?.dataset.id || ''
}
const macCanvas=/Mac/.test(navigator.platform)
function addsToSelection(event) {
  return event.shiftKey || event.metaKey || (!macCanvas && event.ctrlKey)
}
function updateMarquee(g,event) {
  // Draw in viewport pixels, outside the transformed scene. Match the node centers.
  const area=viewport.getBoundingClientRect()
  const left=Math.min(g.clientX,event.clientX)-area.left, top=Math.min(g.clientY,event.clientY)-area.top
  const width=Math.abs(event.clientX-g.clientX), height=Math.abs(event.clientY-g.clientY)
  Object.assign($('marquee').style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'})
  $('marquee').hidden=false
  g.picked=new Set(g.base)
  for (const [id,p] of Object.entries(points)) {
    const x=area.width/2+dx+p.x*zoom, y=area.height/2+dy+p.y*zoom
    if (x>=left && x<=left+width && y>=top && y<=top+height) g.picked.add(id)
  }
  NodeSelection.paint(g.picked)
  $('dragHint').hidden=false
  $('dragHint').textContent='已选 '+g.picked.size+' 项'
  $('dragHint').style.left=Math.min(event.clientX+14,innerWidth-110)+'px'
  $('dragHint').style.top=Math.min(event.clientY+14,innerHeight-44)+'px'
}
function begin(event) {
  if (gesture || event.target.closest('input,.branchToggle,#branchPreview') || !Object.keys(points).length) return
  const pan=event.button===1 || (event.button===0 && viewport.classList.contains('panReady'))
  if (!pan && (event.button!==0 || event.target.closest('.edge'))) return
  if (pan) {
    event.preventDefault()
    document.activeElement?.blur()
  }
  const point=pan ? null : event.target.closest('.point')
  const port=!pan && event.target.closest('[data-port]')?.dataset.port
  if (point && (NodeSelection.active || (!port && addsToSelection(event)))) return
  const id=point?.dataset.id
  const box=!pan && !point
  const base=[]
  if (box && addsToSelection(event)) {
    if (NodeSelection.active) base.push(...NodeSelection.ids)
    else if (selected) base.push(selected)
  }
  gesture={id,port,point,box,base,pointer:event.pointerId,clientX:event.clientX,clientY:event.clientY,
    old:points[id],dx,dy}
}
function drag(event) {
  const g=gesture
  if (!g || g.pointer!==event.pointerId) return
  const x=event.clientX-g.clientX, y=event.clientY-g.clientY
  if (!g.active) {
    if (Math.hypot(x,y)<5) return
    g.active=true
    viewport.setPointerCapture(g.pointer)
    viewport.classList.add(g.box?'choosing':g.port?'linking':'panning')
    if (g.port==='peer') {
      g.peers=Library.sameLevel(maps[mapId],g.id)
      viewport.classList.add('pairing')
      for (const point of $('nodes').children) {
        if (g.peers.includes(point.dataset.id)) point.classList.add('candidate')
      }
    }
    g.point?.classList.add('source')
    menu(false)
  }
  if(g.box) {
    updateMarquee(g,event)
  } else if(!g.id) {
    dx=g.dx+x
    dy=g.dy+y
    transform()
  } else if(g.port) {
    const target=dropTarget(event)
    const dest=points[target] || world(event)
    const start=g.port==='peer'?g.old:{x:g.old.x,y:g.old.y+(g.port==='before'?-1:1)*(g.old.r+5)}
    const preview=$('preview')
    preview.setAttribute('visibility','visible')
    preview.setAttribute('d',g.port==='before'?pathBetween(dest,start):pathBetween(start,dest))
    document.querySelector('.point.target')?.classList.remove('target')
    if(target && target!==g.id && (!g.peers || g.peers.includes(target))) {
      document.querySelector(`.point[data-id="${target}"]`).classList.add('target')
    }
    $('dragHint').hidden=false
    if (g.peers) {
      $('dragHint').textContent=!g.peers.length?'暂无同层技能':g.peers.includes(target)?'松开关联同层技能':'拖到高亮的同层技能'
    } else {
      $('dragHint').textContent=target===null || target===g.id ? '松开取消' :
        (target?'连接为':'松开新建')+(g.port==='before'?'前驱':'后继')
    }
    $('dragHint').style.left=event.clientX+16+'px'
    $('dragHint').style.top=event.clientY+15+'px'
  } else {
    const pos={...g.old,x:g.old.x+x/zoom,y:g.old.y+y/zoom}
    points[g.id]=pos
    g.point.style.left=`calc(50% + ${pos.x}px)`
    g.point.style.top=`calc(50% + ${pos.y}px)`
    drawEdges()
  }
}
function finish(event,cancel=false) {
  const g=gesture
  if (!g || (event?.pointerId!=null && event.pointerId!==g.pointer)) return
  gesture=null
  if (!g.active) {
    if (!cancel && g.box && !NodeSelection.inLab) {
      if (NodeSelection.active) NodeSelection.close()
      else clearSelection()
    }
    return
  }
  if (viewport.hasPointerCapture(g.pointer)) viewport.releasePointerCapture(g.pointer)
  if (g.box) {
    if (!cancel) updateMarquee(g,event)
    $('marquee').hidden=$('dragHint').hidden=true
    if (!cancel && (g.picked.size || NodeSelection.active)) NodeSelection.replace(g.picked)
    else if (NodeSelection.active) NodeSelection.paint()
    else {
      viewport.classList.remove('choosing')
      drawMap()
    }
    return
  }
  viewport.classList.remove('linking','panning','pairing')
  for (const point of viewport.querySelectorAll('.candidate')) point.classList.remove('candidate')
  g.point?.classList.remove('source')
  document.querySelector('.point.target')?.classList.remove('target')
  $('preview').setAttribute('visibility','hidden')
  $('dragHint').hidden=true
  if(cancel) {
    dx=g.dx
    dy=g.dy
    drawMap()
    return
  }
  if(!g.id) return rememberStartView()
  if(g.port) {
    const target=dropTarget(event)
    if(target===null || target===g.id) return
    if(g.port==='peer') {
      if (target) openPeer(g.id,target)
      return
    }
    if(!target) quickAdd(g.id,g.port,world(event))
    else if(g.port==='before') link(target,g.id)
    else link(g.id,target)
  } else {
    const location=positions()
    location[g.id]=freePlace(location[g.id],g.id,location)
    maps[mapId].positions=location
    if (draft?.id===g.id) drawMap()
    else save('')
  }
}
function initCanvas() {
  $('in').onclick=()=>changeZoom(.1)
  $('out').onclick=()=>changeZoom(-.1)
  $('fit').onclick=()=>{ fit(); rememberStartView() }
  $('arrange').onclick=()=>{
    if(maps[mapId]?.positions) {
      remember({zoom,dx,dy})
      delete maps[mapId].positions
      save('已按学习顺序整理 · 可撤销',false)
    } else notify('已按学习顺序整理')
    fit()
    rememberStartView()
  }
  const help=$('canvasHelp').innerHTML
  $('edgeKinds').onclick=event=>{
    const button=event.target.closest('button')
    if (button) chooseKind(button.getAttribute('aria-pressed')==='true'?'':button.textContent)
  }
  const finishEdge=()=>closeEdgeInfo({restoreFocus:true,commit:true})
  $('closeEdge').onclick=$('finishEdge').onclick=finishEdge
  $('edgeInfo').onkeydown=event=>{
    if (event.isComposing || event.keyCode===229) return
    if (event.key==='Escape') {
      event.stopPropagation()
      closeEdgeInfo({restoreFocus:true})
    }
    if ((event.metaKey || event.ctrlKey) && event.key==='Enter') {
      event.preventDefault()
      finishEdge()
    }
  }
  $('disconnect').onclick=()=>{
    if (!inspectedEdge) return
    const {from,to}=inspectedEdge.dataset
    const peer=Library.peer(maps[mapId],from,to)
    closeEdgeInfo()
    if (peer) {
      Library.removePeer(maps[mapId],from,to)
      return save('已断开'+associationName(peer)+' · 可撤销')
    }
    link(from,to,true)
  }
  const dismiss=event=>{
    if (inspectedEdge && !$('edgeInfo').contains(event.target)) closeEdgeInfo({commit:true})
  }
  document.addEventListener('pointerdown',dismiss,true)
  document.addEventListener('focusin',dismiss)
  window.addEventListener('resize',()=>closeEdgeInfo({commit:true}))
  viewport.addEventListener('pointerover',event=>{
    const edge=event.target.closest('.edge')
    if (gesture || !edge) return
    const {from,to}=edge.dataset
    const summary=edgeSummary(from,to)
    if (edge.classList.contains('peerEdge')) {
      const pair=Library.peer(maps[mapId],from,to)
      $('canvasHelp').textContent=`${byId(from).name} ${pair.extension?'—':'↔'} ${byId(to).name}\n${summary || associationName(pair)+' · 不影响解锁'}`
      return
    }
    $('canvasHelp').textContent=summary
      ? `${byId(from).name} → ${byId(to).name}\n${summary}`
      : `「${byId(from).name}」是「${byId(to).name}」的前驱\n${edgeState(from)} · 单击补充学习理由`
  })
  viewport.addEventListener('pointerout',event=>{
    if (event.target.closest('.edge')) $('canvasHelp').innerHTML=help
  })
  viewport.addEventListener('pointerdown',begin)
  viewport.addEventListener('pointermove',drag)
  document.addEventListener('pointerup',event=>finish(event))
  viewport.addEventListener('lostpointercapture',event=>finish(event,true))
  document.addEventListener('pointercancel',event=>finish(event,true))
  const releasePan=()=>viewport.classList.remove('panReady')
  window.addEventListener('blur',()=>{releasePan();finish(null,true)})
  document.addEventListener('keyup',event=>{if(event.code==='Space') releasePan()})
  viewport.addEventListener('click',event=>{
    if (NodeSelection.active) return
    const edge=event.target.closest('.edge')
    if (edge) {
      $('canvasHelp').innerHTML=help
      return inspectEdge(edge,event.clientX,event.clientY)
    }
    const id=event.target.closest('.point')?.dataset.id
    const button=event.target.closest('button')
    if (!id || !button) return
    if (button.dataset.port==='peer') return choosePeer(id)
    if (button.dataset.port) quickAdd(id,button.dataset.port)
  })
  viewport.addEventListener('dblclick',event=>{
    if (!NodeSelection.active && !event.target.closest('.point,.edge,#branchPreview')) quickAdd(null,null,world(event))
  })
  document.addEventListener('keydown',event=>{
    if (dialog.open || event.target.matches('input,textarea') || event.isComposing || CoreTree.active) return
    if (event.key==='Escape' && gesture) return finish(null,true)
    if (event.code==='Space' && !event.target.closest('.edge')) {
      // A focused button still accepts Space until a pan begins and blurs it.
      if (!event.target.closest('button')) event.preventDefault()
      viewport.classList.add('panReady')
      return
    }
    if (NodeSelection.active) {
      if(event.key==='Escape') NodeSelection.close()
      return
    }
    if (inspectedEdge) return
    if (event.key==='Escape' && Branches.active) return Branches.collapse()
    if (event.key==='Escape') return clearSelection()
    if (event.target.closest('#branchPreview')) return
    const edge=event.target.closest('.edge')
    if (edge && ['Enter',' '].includes(event.key)) {
      event.preventDefault()
      const rect=edge.getBoundingClientRect()
      return inspectEdge(edge,rect.left+rect.width/2,rect.top+rect.height/2)
    }
    if(gesture || event.repeat) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='z' && !event.shiftKey) {
      event.preventDefault()
      undo()
    }
    if (!edge && selected && ['Backspace','Delete'].includes(event.key)) {
      event.preventDefault()
      deleteNode(selected)
    }
  })
}
