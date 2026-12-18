// Form fields are optional. Give empty objects stable IDs and readable labels.
function formFields(type, item, more = '') {
  const kind = item ? '编辑' : '新建'
  const node = type==='节点'
  modal(kind+type, `<form id="editor">
    <label>${type}名称
      <input id="name" maxlength="60" placeholder="留空显示为未命名${type}" autocomplete="off">
    </label>
    <div class="line descriptionTitle">
      <label for="description">${node?'用途说明':'说明'}（选填）</label>
      ${node?`<button type="button" class="inline" id="explainNow">${icon('spark',16)}<span></span></button>`:''}
    </div>
    <textarea id="description" rows="${node?3:2}" maxlength="${node?1100:500}" placeholder="${node?'这个任务能用来做什么？例如，自动汇总销售数据，生成一份周报。':'记录想要达成的目标'}"></textarea>
    ${node?`<div id="usageDraft" hidden>
      <p role="status"></p>
      <button type="button" class="inline" id="applyUsage" hidden>采用这段说明</button>
    </div>`:''}
    ${more}
    <p id="error" role="alert"></p>
    <button type="submit" class="primary">${item?'保存修改':'创建'+type}</button>
  </form>`)
  $('name').value = item?.name || ''
  $('description').value = item?.why || ''
  if (node) SkillLab.bindUsage()
  $('name').focus()
}
function values() {
  return {name:$('name').value, why:$('description').value}
}
function editTree(id) {
  formFields('树', maps[id])
  $('editor').onsubmit = event => {
    event.preventDefault()
    const target = id || 'tree-'+crypto.randomUUID()
    Library.putTree(db, target, values())
    dialog.close()
    if (!id) switchMap(target)
    const overview=CoreTree.active
    save(id ? '已更新树' : '已创建空树',true,!overview)
    if (overview) CoreTree.show()
  }
}
function editNode(id,focusUsage=false) {
  const item = byId(id)
  const isRoot=maps[mapId].root===id
  const candidates = isRoot?[]:Library.canvasMembers(db,mapId).filter(s => s.id !== id)
  const choices = candidates.map(s => `<label>
    <input name="requires" type="checkbox" value="${s.id}" ${item?.requires.includes(s.id)?'checked':''}>
    ${escapeText(s.name)}</label>`).join('')
  formFields('节点', item, `
    <label>预计练习时间（分钟，选填）
      <input type="number" id="estimate" min="1" step="1" max="999999" placeholder="未设置" value="${item?.estimate || ''}">
    </label>
    ${choices ? `<fieldset><legend>前驱节点（可多选，无需先掌握）</legend>
      <div class="requirements">${choices}</div></fieldset>` : ''}`)
  if (focusUsage) $('description').focus()
  $('editor').onsubmit = event => {
    event.preventDefault()
    const requires = isRoot?item.requires:new FormData(event.target).getAll('requires')
    try {
      Library.putNode(db, isRoot?maps[mapId].parent:mapId, id, {
        ...values(), estimate:Number($('estimate').value) || null, requires
      })
    } catch (error) {
      $('error').textContent = error.message
      return
    }
    dialog.close()
    if (NodeSelection.active) {
      save('已更新节点',true,false)
      drawMap()
      NodeSelection.refresh()
      return
    }
    selected = id
    panel.scrollTop = 0
    save('已更新节点')
    reveal()
  }
}

function showCleanup(button) {
  const count=mapId && !CoreTree.active ? Library.emptyNodeIds(db,mapId).filter(id=>id!==draft?.id).length : 0
  button.hidden=!count
  button.querySelector('span').textContent='清理本层空节点（'+count+'）'
}
function cleanTree() {
  if (!mapId || CoreTree.active) return
  discardDraft()
  const removed=Library.clearEmptyNodes(db,mapId)
  if (!removed.size) return render()
  if (removed.has(selected)) selected=null
  save('已清理 '+removed.size+' 个空节点 · 可撤销')
}
$('cleanTree').onclick=cleanTree

function deleteNode(id) {
  if (draft?.id===id) return clearSelection()
  if (id===maps[mapId].root) return notify('根节点和上层共用，请在上层删除')
  if (progress.entries.some(e=>e.id===id) || byId(id).branch || progress.mastered.includes(id)) {
    confirmDelete(id)
  } else {
    removeNode(id)
  }
}
function removeNode(id) {
  maps[mapId].positions = positions()
  Library.remove(db, mapId, id)
  if (selected===id) selected = null
  save('已删除节点 · 可撤销')
  reveal()
}

function confirmDelete(nodeId) {
  const tree = maps[mapId]
  const name = nodeId ? byId(nodeId).name : tree.name
  const ids = new Set(nodeId ? [nodeId] : tree.rows.flat())
  const count = progress.entries.filter(e => ids.has(e.id)).length
  const branch = [...ids].some(id => byId(id).branch)
  const label = nodeId ? '节点' : '树'
  const effect = nodeId ? '仅移除此节点和相关连线，保留后续节点。' : '将同时删除树内的 '+ids.size+' 个节点。'+(tree.root?'上层的根节点和练习记录会保留。':'')
  modal('删除'+label+'？', `
    <p>确定删除「${escapeText(name)}」吗？${effect}${branch?'关联的子树会单独保留。':''}</p>
    <p>${count?'同时删除 '+count+' 条练习记录。':''}本次打开期间可以撤销。</p>
    <div class="choice">
      <button class="secondary" id="cancel">取消</button>
      <button class="secondary destructive" id="confirm">确认删除</button>
    </div>`)
  $('cancel').onclick = () => dialog.close()
  $('confirm').onclick = () => {
    dialog.close()
    if (nodeId) return removeNode(nodeId)
    Library.remove(db, mapId)
    mapId = tree.parent || Object.keys(maps)[0] || null
    selected = null
    dx = dy = 0
    zoom = 1
    save('已删除'+label)
    fit()
  }
}

function searchLibrary() {
  modal('搜索树和节点', `
    <input id="query" type="search" aria-label="搜索名称或说明" placeholder="输入名称或说明" autocomplete="off">
    <div class="choice">
      <button class="secondary" data-type="all">全部</button>
      <button class="secondary" data-type="tree">树</button>
      <button class="secondary" data-type="node">节点</button>
    </div>
    <div id="results"></div>`)
  let type = 'all'
  const filters = dialog.querySelectorAll('[data-type]')
  function update() {
    filters.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === type)))
    const results = Library.search(db, $('query').value, type)
    $('results').innerHTML = results.map(({mapId,item}) => {
      const action = item.id ? `data-select="${item.id}"` : `data-map="${mapId}"`
      const info = item.id ? '节点 · '+escapeText(maps[mapId].name) : '树 · '+Library.canvasRows(item).flat().length+' 个节点'
      return `<button class="option" ${action}>
        <span>${escapeText(item.name)}</span><small>${info}</small>
        ${item.why?`<small>${escapeText(item.why)}</small>`:''}</button>`
    }).join('') || '<p>没有匹配的树或节点。</p>'
    $('results').scrollTop = 0
  }
  for (const button of filters) button.onclick = () => { type = button.dataset.type; update() }
  $('query').oninput = update
  $('query').onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) $('results').querySelector('button')?.click()
  }
  update()
  $('query').focus()
}
$('newTree').onclick = () => editTree()
$('editTree').onclick = () => editTree(mapId)
$('deleteTree').onclick = () => confirmDelete()
$('newNode').onclick = () => quickAdd()
$('search').onclick = searchLibrary
