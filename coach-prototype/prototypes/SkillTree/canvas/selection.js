// A temporary set on this canvas. It never enters the saved tree or undo stack.
const NodeSelection=(()=>{
  const ids=new Set()
  let mode=null

  function paint(picked=ids) {
    for (const node of viewport.querySelectorAll('.node')) {
      const on=picked.has(node.dataset.select)
      node.setAttribute('aria-pressed',String(on))
      node.closest('.point').classList.toggle('picked',on)
    }
  }
  function reset() {
    if (!mode) return
    if (mode==='lab') SkillLab.reset()
    ids.clear()
    mode=null
    viewport.classList.remove('choosing')
    $('multiSelect').setAttribute('aria-pressed','false')
    $('skillLab').setAttribute('aria-pressed','false')
    $('home').setAttribute('aria-current','page')
    $('canvasHelp').hidden=false
  }
  function close() {
    reset()
    renderDetails()
    drawMap()
    panel.scrollTop=0
  }
  function showChips(container) {
    container.innerHTML=[...ids].map(id=>`<button type="button" data-id="${id}" aria-label="取消选择${escapeText(byId(id).name)}">${escapeText(byId(id).name)} ${icon('close',13)}</button>`).join('')
    container.onclick=e=>{
      const button=e.target.closest('button')
      if (button) toggle(button.dataset.id)
    }
  }
  function refresh() {
    paint()
    if (mode==='lab') return SkillLab.refresh()
    $('selectionCount').textContent='已选 '+ids.size+' 项'
    $('clearSelection').disabled=!ids.size
    $('useSelection').disabled=ids.size<2
    showChips($('pickedSkills'))
  }
  function start(next) {
    Branches.collapse()
    mode=next
    panel.hidden=false
    viewport.classList.add('choosing')
    $('multiSelect').setAttribute('aria-pressed','true')
    panel.scrollTop=0
    if (mode==='lab') {
      $('skillLab').setAttribute('aria-pressed','true')
      $('home').removeAttribute('aria-current')
      $('canvasHelp').hidden=true
      SkillLab.open()
      return
    }
    panel.innerHTML=`<div id="selectionPanel">
      <div class="line"><h2>${icon('marquee',21)}多选节点</h2><button id="exitSelection" class="square" aria-label="退出多选">${icon('close')}</button></div>
      <p>单击节点选中或取消。拖动空白处框选，按住 Shift 拖动可追加。</p>
      <div class="line"><h3 id="selectionCount" aria-live="polite"></h3><button class="inline" id="clearSelection">清空选择</button></div>
      <div id="pickedSkills" class="chips selectedSkills"></div>
      <button id="useSelection" class="primary">${icon('spark',17)}用所选技能发散</button>
      <small>至少选两项即可进入技能库，按 Esc 退出多选。</small>
    </div>`
    $('exitSelection').onclick=close
    $('clearSelection').onclick=()=>replace([])
    $('useSelection').onclick=openLab
  }
  function openLab() {
    if (!mode && selected) ids.add(selected)
    start('lab')
    paint()
  }
  function replace(next) {
    ids.clear()
    for (const id of next) ids.add(id)
    if (!mode) start('multi')
    refresh()
  }
  function toggle(id) {
    if (!mode) {
      if (selected) ids.add(selected)
      start('multi')
    }
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    refresh()
  }
  return {ids,paint,reset,close,replace,toggle,openLab,showChips,refresh,
    get active(){return mode!==null},get inLab(){return mode==='lab'}}
})()
