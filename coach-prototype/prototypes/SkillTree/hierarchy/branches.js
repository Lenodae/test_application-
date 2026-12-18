// One in-place outline on the current canvas. Each nested tree has its own layout.
const Branches=(()=>{
  let root=null
  let previousView=null
  const expanded=new Set()
  const count=skill=>maps[skill.branch].rows.flat().length
  function levelButton(skill) {
    const label=skill.branch?'进入子树':'新建下一层'
    return `<button class="levelLink" data-open-level="${skill.id}" title="${escapeText(skill.name)} · ${label}">${icon(skill.branch?'layers':'plus',14)}${label}</button>`
  }
  function badge(skill) {
    if (skill.id===maps[mapId].root) return '<span class="branchToggle rootBadge">根节点</span>'
    if (!skill.branch) return ''
    const open=root===skill.id
    const label=(open?'收起':'展开')+'子技能（'+count(skill)+'）'
    return `<button class="branchToggle" data-expand="${skill.id}" aria-expanded="${open}" aria-label="${label}" title="${label}">${icon(open?'down':'right',14)}${count(skill)}</button>`
  }
  function controls(skill) {
    if (skill.id===maps[mapId].root) return `<div class="branchActions">
      <small>根节点 · 与上层共享进度</small>
      <button class="inline" data-root-after="${skill.id}">${icon('plus',15)}添加后继</button></div>`
    const open=root===skill.id
    return `<div class="branchActions">
      ${skill.branch?`<button class="inline" data-expand="${skill.id}" aria-expanded="${open}">${icon(open?'down':'right',15)}${open?'收起':'展开'} · ${count(skill)} 项</button>
        <button class="inline" data-map="${skill.branch}">${icon('layers',15)}进入子树</button>`:
        `<button class="inline" data-create-level="${skill.id}">${icon('layers',15)}新建下一层</button>`}
      <button class="inline" data-child="${skill.id}">${icon('plus',15)}添加子技能</button>
    </div>`
  }
  function navigation() {
    if (root && (root!==selected || !byId(root)?.branch)) clear()
    const path=Library.treePath(db,mapId)
    const trail=$('treePath')
    trail.hidden=!path.length
    $('detachBranch').hidden=path.length<2
    const parents=path.slice(0,-1).map((id,i)=>{
      const title=escapeText(maps[id].name)
      return `<button ${i===path.length-2?'id="parent"':''} data-map="${id}" title="返回${title}"><span>${title}</span></button>`
    })
    trail.innerHTML=[`<button data-core>${icon('back',14)}核心树</button>`,...parents,
      `<small>第 ${path.length+1} 层 · ${path.length===1?'模块':'子技能树'}</small>`].join(icon('right',12))
    trail.scrollLeft=trail.scrollWidth
    const list=[]
    function visit(id,depth) {
      const tree=maps[id], ids=tree.rows.flat()
      list.push(`<button data-map="${id}" aria-current="${id===mapId}" style="padding-left:${10+Math.min(depth,7)*14}px">
        <span>${depth?'↳ ':''}${escapeText(tree.name)}</span><small>${Library.canvasRows(tree).flat().length} 个节点</small></button>`)
      for (const key of ids) {
        const branch=byId(key).branch
        if (branch) visit(branch,depth+1)
      }
    }
    for (const id of Object.keys(maps)) if (!maps[id].parent) visit(id,0)
    $('treeList').innerHTML=list.join('')
  }
  function add(id) {
    const skill=byId(id)
    const path=Library.treePath(db,mapId)
    const options=skill.branch?[]:Object.keys(maps).filter(key=>!maps[key].parent && !path.includes(key))
    modal('添加子技能',`<form id="childForm">
      <p>放在「${escapeText(skill.name)}」内部，学习状态独立。</p>
      ${options.length?`<label>内容来源<select id="childSource">
        <option value="">新建子技能</option>
        ${options.map(key=>`<option value="${key}">挂接已有树 · ${escapeText(maps[key].name)}</option>`).join('')}
      </select></label>`:''}
      <label id="childField">子技能名称<input id="childName" maxlength="60" autocomplete="off" placeholder="留空创建未命名节点"></label>
      <p id="error" role="alert"></p>
      <button class="primary" id="addChild">添加子技能</button></form>`)
    const source=$('childSource')
    if (source) source.onchange=()=>{
      $('childField').hidden=!!source.value
      $('addChild').textContent=source.value?'挂接为子树':'添加子技能'
    }
    $('childName').focus()
    $('childForm').onsubmit=event=>{
      event.preventDefault()
      try {
        if (source?.value) Library.attachBranch(db,mapId,id,source.value)
        else Library.addChild(db,mapId,id,'tree-'+crypto.randomUUID(),'node-'+crypto.randomUUID(),$('childName').value)
      } catch (error) {
        $('error').textContent=error.message
        return
      }
      dialog.close()
      if (!root) previousView={zoom,dx,dy}
      root=selected=id
      expanded.clear()
      save(source?.value?'已挂接子树 · 可撤销':'已添加子技能 · 可撤销')
      revealOutline()
      const list=$('branchContents')
      if (!source?.value) list.scrollTop=list.scrollHeight
    }
  }
  function outline(treeId) {
    const ids=maps[treeId].rows.flat()
    if (!ids.length) return '<small class="emptyBranch">还没有子技能</small>'
    return ids.map(id=>{
      const skill=byId(id), state=statusOf(id), open=expanded.has(id)
      const name=escapeText(skill.name)
      const toggle=skill.branch?`<button class="foldChild" data-fold="${id}" aria-expanded="${open}" title="${open?'收起':'展开'}${name}" aria-label="${open?'收起':'展开'}${name}">${icon(open?'down':'right',16)}</button>`:''
      return `<div class="childLine">
        ${toggle}
        <button class="childSkill ${state}" data-select="${id}" title="进入子树查看「${name}」">
          ${icon(skill.icon,17)}<span>${name}</span><small>${states[state]}</small>
        </button>
        ${levelButton(skill)}
      </div>${open && skill.branch?`<div class="childLevel">${outline(skill.branch)}</div>`:''}`
    }).join('')
  }
  function mount() {
    const box=$('branchPreview')
    box.hidden=!root
    if (!root) return
    const owner=byId(root), treeId=owner.branch, origin=points[root]
    const scroll=$('branchContents')?.scrollTop || 0
    box.innerHTML=`<div class="line">
      <strong title="${escapeText(maps[treeId].name)}">${icon('layers',16)}<span>${escapeText(maps[treeId].name)}</span> · ${count(owner)}</strong>
      <button class="inline" data-child="${root}" title="添加子技能">${icon('plus',16)}添加</button>
      <button class="inline" data-map="${treeId}">进入子树${icon('right',14)}</button>
      <button class="square" aria-label="收起子技能" data-expand="${root}">${icon('close',16)}</button>
    </div><div id="branchContents">${outline(treeId)}</div>`
    $('branchContents').scrollTop=scroll
    box.style.left='calc(50% + '+origin.x+'px)'
    box.style.top='calc(50% + '+(origin.y+origin.r+58)+'px)'
    // Make room below the owner only for display. Never persist this gap.
    const bottom=origin.y+origin.r+58+box.offsetHeight
    origin.outlineBottom=bottom
    const lower=Object.values(points).filter(p=>p.y>origin.y+25)
    const shift=Math.max(0,bottom+92-Math.min(...lower.map(p=>p.y)))
    for (const point of $('nodes').children) {
      const p=points[point.dataset.id]
      if (p.y<=origin.y+25) continue
      p.shift=shift
      p.y+=shift
      point.style.top='calc(50% + '+p.y+'px)'
    }
  }
  function revealOutline() {
    const box=$('branchPreview')
    zoom=Math.min(1,Math.max(.85,zoom))
    transform()
    const bounds=box.getBoundingClientRect(), area=viewport.getBoundingClientRect()
    const top=viewport.querySelector('.current').getBoundingClientRect().top
    dx+=Math.max(0,area.left+18-bounds.left)-Math.max(0,bounds.right-area.right+18)
    dy+=Math.max(0,area.top+78-top)-Math.max(0,bounds.bottom-area.bottom+68)
    transform()
  }
  function clear() {
    root=null
    previousView=null
    expanded.clear()
    $('branchPreview').replaceChildren()
    $('branchPreview').hidden=true
  }
  function collapse() {
    if (!root) return
    if (previousView) ({zoom,dx,dy}=previousView)
    clear()
    renderDetails()
    drawMap()
  }
  function openLevel(ownerId, name='') {
    const owner=byId(ownerId)
    if (owner.branch) return switchMap(owner.branch)
    // An expanded list can contain skills several maps below the current canvas.
    if (!maps[mapId].rows.flat().includes(ownerId)) {
      const parent=Object.keys(maps).find(key=>maps[key].rows.flat().includes(ownerId))
      switchMap(parent,ownerId)
    }
    const id='tree-'+crypto.randomUUID()
    Library.putTree(db,id,{name:name.trim() || owner.name,why:''})
    Library.attachBranch(db,mapId,ownerId,id)
    switchMap(id)
    save('已将「'+owner.name+'」作为根节点 · 可撤销')
  }
  function init() {
    $('detachBranch').onclick=()=>{
      const atRoot=selected===maps[mapId].root
      Library.detachBranch(db,mapId)
      if (atRoot) selected=null
      save('已移到顶层 · 可撤销')
    }
    document.addEventListener('click',event=>{
      const target=event.target.closest('button')
      if (!target) return
      if (target.dataset.rootAfter) return quickAdd(target.dataset.rootAfter,'after')
      const {child,expand,fold,createLevel,openLevel:level}=target.dataset
      if (createLevel || level) return openLevel(createLevel || level)
      if (child) return add(child)
      if (expand) {
        if (root===expand) return collapse()
        clear()
        previousView={zoom,dx,dy}
        root=expand
        select(expand,true)
        revealOutline()
      }
      if (fold) {
        if (expanded.has(fold)) expanded.delete(fold)
        else expanded.add(fold)
        drawMap()
        revealOutline()
        const row=$('branchContents').querySelector(`[data-fold="${fold}"]`)
        row.focus({preventScroll:true})
      }
    })
  }
  return {init,navigation,badge,controls,add,openLevel,mount,collapse,get active(){return !!root}}
})()
