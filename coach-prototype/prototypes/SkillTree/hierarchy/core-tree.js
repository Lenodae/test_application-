// The overview is derived from the user's trees. It has no synthetic skill records.
const CoreTree=(()=>{
  const folded=new Set()
  function closePreview() {
    const panel=$('corePreview')
    if (!panel) return
    const trigger=panel.parentElement.querySelector('[data-preview]')
    trigger.setAttribute('aria-expanded','false')
    trigger.removeAttribute('aria-controls')
    panel.remove()
    return trigger
  }
  function togglePreview(trigger) {
    if (closePreview()===trigger) return
    const id=trigger.dataset.preview, tree=maps[id]
    const rows=Library.canvasRows(tree).flat().map(key=>{
      const skill=byId(key), state=statusOf(key)
      const label=`${icon(skill.icon,16)}<span>${escapeText(skill.name)}</span><small>${states[state]}</small>`
      const hint=skill.why?.trim()
      return hint ? `<details class="${state}"><summary class="previewRow">${label}</summary><p>${escapeText(hint)}</p></details>` :
        `<div class="previewRow ${state}">${label}</div>`
    })
    const panel=document.createElement('section')
    panel.id='corePreview'
    panel.setAttribute('aria-label',tree.name+' · 本层预览')
    panel.innerHTML=`<div class="previewList">
      ${tree.why?`<p>${escapeText(tree.why)}</p>`:''}
      ${rows.join('') || '<p>这一层还没有技能。</p>'}
    </div>
    <button class="enterMap" data-map="${id}">进入此层${icon('right',15)}</button>`
    trigger.setAttribute('aria-expanded','true')
    trigger.setAttribute('aria-controls',panel.id)
    trigger.parentElement.querySelector('.coreActions').before(panel)
    trigger.parentElement.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function show() {
    if (draft) clearSelection()
    if (NodeSelection.active) NodeSelection.close()
    Branches.collapse()
    closeEdgeInfo({commit:true})
    menu(false)
    const core=$('coreTree')
    core.hidden=false
    document.body.classList.add('overview')
    $('skillLab').disabled=true
    const modules=Object.keys(maps).filter(id=>!maps[id].parent)
    const total=skills.length
    const mastered=progress.mastered.length
    const nodes=new Map(skills.map(s=>[s.id,s]))
    const done=new Set(progress.mastered)
    function branch(id,owner) {
      const tree=maps[id], ids=tree.rows.flat()
      const children=ids.map(key=>nodes.get(key)).filter(s=>s.branch)
      const visible=Library.canvasRows(tree).flat()
      const complete=visible.filter(key=>done.has(key)).length
      const name=escapeText(tree.name)
      const subtitle=owner && owner.name!==tree.name ? escapeText(owner.name) : (owner?'子技能树':'模块')
      const open=!folded.has(id)
      const glyph=owner?.icon || nodes.get(tree.start)?.icon || 'layers'
      return `<li><div class="coreModule">
        <button data-preview="${id}" title="预览${name} · 再点收起" aria-expanded="false">
          <span class="coreIcon">${icon(glyph,22)}</span>
          <span class="coreText"><small>${subtitle}</small><strong>${name}</strong></span>
          <span class="coreMeter"><i style="width:${visible.length?complete*100/visible.length:0}%"></i></span>
          <small class="coreProgress">${visible.length?complete+' / '+visible.length+' 已掌握':'还没有节点'}${icon('down',14)}</small>
        </button>
        <button class="coreMore" aria-haspopup="menu" aria-label="${name}的更多操作" title="更多操作">${icon('more',18)}</button>
        <div class="coreActions">
          <button class="inline" data-add-level="${id}">${icon('plus',14)}新建下一层</button>
          ${startButton(id)}
        </div>
        ${children.length?`<button data-fold-map="${id}" aria-expanded="${open}" aria-label="${open?'收起':'展开'}${name}的子树">${icon(open?'minus':'plus',14)}</button>`:''}
      </div>${children.length && open?`<ul>${children.map(s=>branch(s.branch,s)).join('')}</ul>`:''}</li>`
    }
    core.innerHTML=`<div class="coreDiagram">
      <div class="coreRoot">
        <span>${icon('tree',36)}</span>
        <h1>核心树</h1>
        <small>${modules.length} 个模块 · ${mastered} / ${total} 已掌握</small>
        <button class="inline" id="addModule">${icon('plus',15)}添加模块</button>
        ${startButton('core')}
      </div>
      ${modules.length?`<ul>${modules.map(id=>branch(id)).join('')}</ul>`:''}
    </div>`
    $('addModule').onclick=()=>editTree()
    core.onkeydown=event=>{
      if (event.key==='Escape') closePreview()?.focus({preventScroll:true})
    }
    core.onclick=event=>{
      const trigger=event.target.closest('[data-preview]')
      if (trigger) return togglePreview(trigger)
      if (!event.target.closest('.coreModule')) closePreview()
      const add=event.target.closest('[data-add-level]')
      if (add) return createLevel(add.dataset.addLevel)
      const button=event.target.closest('[data-fold-map]')
      if (!button) return
      const id=button.dataset.foldMap
      if (folded.has(id)) folded.delete(id)
      else folded.add(id)
      show()
      core.querySelector(`[data-fold-map="${id}"]`).focus({preventScroll:true})
    }
    drawLandscape($('landscape'))
  }
  function hide() {
    $('coreTree').hidden=true
    $('coreTree').replaceChildren()
    document.body.classList.remove('overview')
  }
  function createLevel(parent) {
    const available=Library.members(db,parent).filter(s=>!s.branch)
    modal('新建下一层',`<form id="levelForm">
      <p>在「${escapeText(maps[parent].name)}」下新建子树，入口技能会直接成为根节点。</p>
      <label>子技能树名称
        <input id="levelName" maxlength="60" autocomplete="off" placeholder="例如，数据可视化">
      </label>
      <label ${available.length?'':'hidden'}>本层入口
        <select id="levelOwner">
          <option value="">新建同名技能</option>
          ${available.map(s=>`<option value="${s.id}">使用已有技能 · ${escapeText(s.name)}</option>`).join('')}
        </select>
      </label>
      <p id="levelHint">本层会增加一个同名技能，点它就能进入这棵子树。</p>
      <button class="primary">创建并进入</button></form>`)
    const input=$('levelName'), owner=$('levelOwner')
    input.focus()
    owner.onchange=()=>{
      input.placeholder=owner.value ? byId(owner.value).name : '例如，数据可视化'
      $('levelHint').hidden=!!owner.value
    }
    $('levelForm').onsubmit=event=>{
      event.preventDefault()
      const name=input.value.trim()
      let id=owner.value
      dialog.close()
      switchMap(parent)
      // Create the entrance and its subtree in a single undo step.
      if (!id) {
        id='node-'+crypto.randomUUID()
        const pos=freePlace({x:0,y:0})
        Library.putNode(db,parent,id,{name,why:'',estimate:null,requires:[]})
        maps[parent].positions={...positions(),[id]:pos}
      }
      folded.delete(parent)
      Branches.openLevel(id,name)
    }
  }
  return {show,hide,createLevel,get active(){return !$('coreTree').hidden}}
})()
