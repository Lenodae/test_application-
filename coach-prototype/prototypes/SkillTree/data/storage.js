const key = 'warm-coach.tech-tree.library.v2'

function day(offset=0) {
  const d = new Date()
  d.setDate(d.getDate()+offset)
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(v=>String(v).padStart(2,'0')).join('-')
}

let startInCore=false
function loadLibrary() {
  let previous
  try {
    const stored = JSON.parse(localStorage.getItem(key))
    if (stored?.maps && stored.skills && stored.progress) return stored
    previous = JSON.parse(localStorage.getItem('warm-coach.tech-tree.demo.v1'))
  } catch {}
  const progress = previous?.entries && previous.mastered ? previous : demo(day(),day(-1))
  startInCore=true
  return {maps:exampleMaps, skills:exampleSkills, progress, mapId:'talk'}
}
let db = loadLibrary()
Library.mergeDescriptions(db.skills)
Library.restoreRoots(db)
let {maps, skills, progress} = db
// Opening preferences are independent of the last edit and its undo history.
const startKey=key+'.start'
const startViewKey=startKey+'.view'
let startTree=null
try {
  startTree=localStorage.getItem(startKey)
  if (startTree && startTree!=='core' && !Object.hasOwn(maps,startTree)) {
    startTree='core'
    localStorage.setItem(startKey,startTree)
    localStorage.removeItem(startViewKey)
  }
} catch {}
if (startTree) {
  startInCore=startTree==='core'
  if (!startInCore) db.mapId=startTree
}
// Selection belongs to this view, even when an older save includes a node.
delete db.selected
let mapId=db.mapId, selected=null

// Save completed camera changes only. Drawing, selecting and dragging a node
// must not replace the saved view with an intermediate transform.
function rememberStartView() {
  if (!mapId || startTree!==mapId || CoreTree.active) return
  try {
    localStorage.setItem(startViewKey,JSON.stringify({id:mapId,zoom,dx,dy}))
  } catch {
    notify('浏览器未能保存画布位置和缩放')
  }
}
function restoreCanvasView() {
  let view
  if (mapId && startTree===mapId) {
    try { view=JSON.parse(localStorage.getItem(startViewKey)) } catch {}
  }
  if (!view || view.id!==mapId || ![view.zoom,view.dx,view.dy].every(Number.isFinite)
      || view.zoom<.3 || view.zoom>2) return fit()
  ;({zoom,dx,dy}=view)
  transform()
}

function toggleStart(id) {
  const next=id===startTree?null:id
  try {
    if (next) localStorage.setItem(startKey,next)
    else localStorage.removeItem(startKey)
  } catch {
    return notify('浏览器未能保存默认首页')
  }
  startTree=next
  for (const button of document.querySelectorAll('[data-start-tree]')) {
    button.outerHTML=startButton(button.dataset.startTree)
  }
  notify(next?'已将「'+(id==='core'?'核心树':maps[id].name)+'」设为默认首页':'已取消默认首页')
  if (next && next===mapId && !CoreTree.active) rememberStartView()
  else {
    try { localStorage.removeItem(startViewKey) } catch {}
  }
}
// Keep a single undo history across edits, including deleted practice records.
const revisions = []
let snapshot = {...structuredClone(db),selected}
function remember(view=null) {
  revisions.push({data:snapshot,view})
  if (revisions.length > 30) revisions.shift()
}
function save(text, record=true, refresh=true) {
  draft=null
  db.mapId = mapId
  if (record) remember()
  snapshot = {...structuredClone(db),selected}
  $('undo').disabled = revisions.length === 0
  try { localStorage.setItem(key, JSON.stringify(db)) }
  catch { text += '（仅本次页面有效）' }
  if (refresh) render()
  if (text) notify(text)
}
function undo() {
  if (dialog.open) return
  if (draft) return clearSelection()
  if (!revisions.length) return
  const {data,view}=revisions.pop()
  ;({selected,...db} = data)
  if (view) ({zoom,dx,dy}=view)
  ;({maps, skills, progress, mapId} = db)
  save('已撤销', false)
  if (!view) reveal()
  else rememberStartView()
}
