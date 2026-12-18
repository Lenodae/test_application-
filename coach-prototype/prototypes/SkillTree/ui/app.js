const $ = id => document.getElementById(id)
const byId = id => skills.find(s => s.id === id)
const states = {locked:'未解锁', ready:'待学习', active:'学习中', done:'已掌握'}
const stateIcons = {locked:'lock', ready:'play', active:'clock', done:'tick'}

const statusOf = id => SkillTree.status(byId(id), progress)
const minutes = n => n < 60 ? n+' 分钟' : Math.floor(n/60)+' 小时' + (n%60 ? ' '+n%60+' 分' : '')

function escapeText(value) {
  const el = document.createElement('span')
  el.textContent = value
  return el.innerHTML.replaceAll('"','&quot;')
}

let zoom = 1, dx = 0, dy = 0, toastTimer
const viewport = $('viewport'), dialog = $('dialog'), panel = $('details')
function notify(text) {
  clearTimeout(toastTimer)
  $('toast').textContent = text
  $('toast').hidden = false
  toastTimer = setTimeout(()=> $('toast').hidden=true, 3200)
}
function startButton(id) {
  const active=startTree===id
  const label=active?'点击取消默认首页':'下次直接打开这棵树'
  return `<button class="startTree inline" data-start-tree="${id}" aria-pressed="${active}" title="${label}">
    ${icon('pin',16)}${active?'已设为默认首页':'设为默认首页'}</button>`
}

$('undo').onclick = undo

function render() {
  CoreTree.hide()
  NodeSelection.reset()
  const map = maps[mapId], ids = map ? Library.canvasRows(map).flat() : []
  const name = map?.name || '我的科技树'
  $('choose').innerHTML = '<span>'+escapeText(name)+'</span>'+icon('down',19)
  $('choose').title = name
  Branches.navigation()
  $('homePin').innerHTML = map ? startButton(mapId) : ''
  $('count').innerHTML = map ? `<span>本层已掌握 <b>${ids.filter(id=>statusOf(id)==='done').length}</b> / ${ids.length} 个节点</span>` : ''
  if (map?.why) {
    const description=document.createElement('span')
    description.textContent=map.why
    description.title=map.why
    $('count').append(description)
  }
  $('editTree').hidden = $('deleteTree').hidden = $('newNode').disabled = !map
  $('skillLab').disabled=false
  $('coach').hidden = !selected || selected===map?.root || selected.startsWith('node-')
  $('canvasHelp').hidden = document.querySelector('.legend').hidden = !ids.length
  $('tools').hidden = !ids.length && !revisions.length
  for (const button of $('tools').children) {
    if (button.id !== 'undo') button.hidden = !ids.length
  }
  $('empty').hidden = !!ids.length
  $('empty').innerHTML = ids.length ? '' : `
    <span class="emptyIcon">${icon('tree',38)}</span>
    <h2>${map?'这棵树还没有节点':'还没有科技树'}</h2>
    <p>${map?'双击空白处新建节点，拖动节点上的 ＋ 连线。':'新建一棵空树，再添加你想练习的节点。'}</p>
    <button class="primary" id="first">${icon('plus')}${map?'新建第一个节点':'新建第一棵树'}</button>`
  if (!ids.length) $('first').onclick=()=>map?quickAdd():editTree()
  renderDetails()
  drawMap()
}
function reveal() {
  const target = document.querySelector('.node[aria-pressed=true]')
  if (!target) return
  const bounds = target.getBoundingClientRect(), area = viewport.getBoundingClientRect()
  if (bounds.top < area.top+100 || bounds.bottom > area.bottom-90 || bounds.left < area.left+35 || bounds.right > area.right-35) {
    dx += area.left + area.width/2 - bounds.left - bounds.width/2
    dy += area.top + area.height/2 - bounds.top - bounds.height/2
    transform()
  }
}
function select(id, keepView=false) {
  if (draft && draft.id!==id) discardDraft()
  const owner = !CoreTree.active && maps[mapId]?.root===id ? mapId :
    Object.keys(maps).find(k=>maps[k].rows.flat().includes(id))
  if (!keepView && (owner!==mapId || !viewport.contains(document.activeElement))) {
    zoom = 1
    dx = dy = 0
  }
  mapId=owner
  selected=id
  snapshot.mapId=mapId
  snapshot.selected=draft?.id===id?null:selected
  render()
  if (!keepView) reveal()
  panel.scrollTop=0
}
function clearSelection() {
  if (!selected) return
  discardDraft()
  selected=snapshot.selected=null
  render()
}
function switchMap(id,focus=null) {
  discardDraft()
  mapId=id
  selected=focus
  if(snapshot.maps[id]) { snapshot.mapId=id; snapshot.selected=focus }
  render()
  restoreCanvasView()
  panel.scrollTop=0
}
function menu(open) {
  if (open) showCleanup($('cleanTree'))
  $('menu').hidden=!open
  $('choose').setAttribute('aria-expanded',String(open))
}
$('choose').onclick=()=>menu($('menu').hidden)
Branches.init()
$('home').onclick=CoreTree.show
$('multiSelect').onclick=()=>NodeSelection.active ? NodeSelection.close() : NodeSelection.replace([])
$('aiTree').onclick=()=>TreePlan.open()
$('skillLab').onclick=()=>{
  if (!Object.keys(points).length) return TreePlan.open()
  if (NodeSelection.inLab) NodeSelection.close()
  else NodeSelection.openLab()
}
document.addEventListener('click',e=>{
  if (!e.target.closest('#choose,#home')) menu(false)
  const btn=e.target.closest('button')
  if (btn?.dataset.startTree) return toggleStart(btn.dataset.startTree)
  if (btn?.dataset.select) {
    if (viewport.contains(btn) && (NodeSelection.active || addsToSelection(e))) {
      return NodeSelection.toggle(btn.dataset.select)
    }
    if (dialog.open) dialog.close()
    if (e.target.closest('.label') && selected===btn.dataset.select) return inlineName(selected)
    select(btn.dataset.select,!!btn.closest('.point'))
    if (e.detail===0) document.querySelector('.node[aria-pressed=true]').focus()
  }
  if (btn?.dataset.map) {
    if (dialog.open) dialog.close()
    switchMap(btn.dataset.map)
  }
  if (btn?.hasAttribute('data-core')) CoreTree.show()
})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !dialog.open && !$('menu').hidden) {
    e.stopImmediatePropagation()
    menu(false)
  }
})
function modal(title,content) {
  dialog.innerHTML=`<div class="line"><h2 id="dialogTitle">${escapeText(title)}</h2><button id="close" class="square" aria-label="关闭">${icon('close',21)}</button></div>${content}`
  $('close').onclick=()=>dialog.close()
  dialog.showModal()
}

document.querySelector('.legend').innerHTML=Object.entries(states).map(([key,label])=>
  `<span class="${key}">${label}</span>`).join('')
for(const button of document.querySelectorAll('[data-icon]')) {
  button.insertAdjacentHTML('afterbegin',icon(button.dataset.icon))
}
initCanvas()
render()
restoreCanvasView()
if (startInCore) CoreTree.show()
new ResizeObserver(()=>{
  drawLandscape($('landscape'))
  // Opening the sidebar may already have redrawn the canvas synchronously.
  if (viewport.clientWidth===drawnWidth && viewport.clientHeight===drawnHeight) return
  if (!document.querySelector('.quickName')) drawMap()
}).observe(viewport)
