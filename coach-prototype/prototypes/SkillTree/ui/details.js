function relationship(skill, compact=false) {
  const state = statusOf(skill.id)
  const glyph = stateIcons[state]
  return `<button data-select="${skill.id}" class="${state} ${compact?'':'row'}">
     <span class="type">${icon(glyph,compact?15:17)}</span>${escapeText(skill.name)}
     ${compact?'':icon('right',15)}</button>`
}
function learningStatus(state,remaining) {
  return `<section class="learningStatus" aria-label="学习状态">
    <ol>${Object.entries(states).map(([key,label])=>{
      return `<li class="${key}" ${key===state?'aria-current="step"':''}>
        <button type="button" data-status="${key}" aria-pressed="${key===state}">
          <span>${icon(stateIcons[key],15)}</span>${label}
        </button></li>`
    }).join('')}
    </ol>
    <small>点击图标或文字切换状态，保留练习记录</small>
    ${state==='locked' && remaining?`<div class="unlockChoice"><small>可直接选「已掌握」</small>
      <button id="unlock">${icon('unlock',16)}直接解锁</button></div>`:''}
  </section>`
}
function renderDetails() {
  panel.hidden = !selected
  if (!selected) {
    panel.replaceChildren()
    return
  }
  const skill = byId(selected), state=statusOf(selected)
  // A missing practice helper must not prevent the tree from being drawn.
  const hasPractice = typeof Practice !== 'undefined'
  const {total, today, history} = hasPractice
    ? Practice.summary(progress.entries,selected,day())
    : {total:0, today:0, history:[]}
  const items = history.filter(entry=>entry.note)
  const isRoot=maps[mapId].root===selected
  const next = SkillTree.next(Library.members(db,mapId),selected)
  const peers=(maps[mapId].peers || []).filter(p=>p.from===selected || p.to===selected)
  const locked = state==='locked'
  const requires=isRoot?[]:skill.requires
  const missing = requires.map(byId).filter(s=>statusOf(s.id)!=='done')
  panel.innerHTML = `
    <div class="line">
      <div class="nodeActions">
        <button class="inline" id="editNode">${icon('pen',16)}编辑节点</button>
        ${isRoot?`<button class="inline" data-map="${maps[mapId].parent}">${icon('back',16)}返回上层</button>`:
          `<button class="inline danger" id="deleteNode">${icon('trash',16)}删除节点</button>`}
      </div>
      <span class="pill ${state}">${states[state]}</span>
    </div>
    <div class="title"><span class="symbol ${state}">${icon(skill.icon,26)}</span>
      <h1><button id="renameNode" title="点击修改节点名称">${escapeText(skill.name)}</button></h1>
    </div>
    ${learningStatus(state,missing.length)}
    <div class="line"><label for="inlineUsage"><strong>用途说明</strong></label>
      <button class="inline" id="writeUsage">${icon('spark',16)}<span></span></button></div>
    <textarea id="inlineUsage" class="skillDescription" rows="3" maxlength="1100" placeholder="这个技能能用来做什么？"></textarea>
    <small id="usageStatus" role="status" hidden></small>
    ${Branches.controls(skill)}
    ${hasPractice ? '' : '<p role="alert">未能加载练习统计脚本 practice.js。请检查原型文件是否完整。</p>'}
    <div class="tally" ${hasPractice?'':'hidden'}>
      <div><small>预计掌握</small><b>${skill.estimate?minutes(skill.estimate):'未设置'}</b></div>
      <div><small>累计练习</small><b>${minutes(total)}</b></div>
      <div><small>今日投入</small><b>${minutes(today)}</b></div>
    </div>
    <div class="meter" ${hasPractice && skill.estimate?'':'hidden'} title="练习用时占预估时间的比例，掌握情况由你确认"><div style="width:${Math.min(100,total*100/(skill.estimate||1))}%"></div></div>
    <div class="${state==='done'?'':'cta'}">
      <button class="primary" id="start" ${hasPractice?"":"hidden"}>${icon('play',16)}${state==='active'?'继续练习':state==='done'?'再次练习':'开始练习'}</button>
      ${state==='done'?'':`<button class="secondary" id="master">${icon('tick',17)}标记掌握</button>`}
    </div>
    ${requires.length ? `<section class="section"><div class="line"><h3>${selected==='reports'?'组合技能':'前驱技能'}</h3><small>${requires.length-missing.length} / ${requires.length} 已掌握</small></div>
      <div class="chips">${requires.map(id=>relationship(byId(id),true)).join('')}</div></section>`:''}
    ${[true,false].map(extension=>{
      const pairs=peers.filter(p=>!!p.extension===extension)
      if (!pairs.length) return ''
      const title=associationName(pairs[0])
      return `<section class="section"><div class="line"><h3>${title}</h3><small>不影响解锁</small></div>
        ${pairs.map(p=>{
          const other=p.from===selected?p.to:p.from
          return `<button class="row peerRow" data-peer="${other}">${extension?'—':'↔'} ${escapeText(byId(other).name)}<small>${escapeText(p.kind || title)}</small></button>`
        }).join('')}</section>`
    }).join('')}
    ${next.length ? `<section class="section"><div class="line"><h3>后续技能</h3></div>${next.map(s=>relationship(s)).join('')}</section>`:''}
    ${locked || !hasPractice?'':`<section class="section">
      <div class="line"><h3>练习成果</h3><button class="inline" id="add">${icon('plus',16)}添加成果</button></div>
      <div class="items">${items.map(e=>`<div class="item">${icon(e.icon||'file',18)}<span>${escapeText(e.note)}</span><small>${e.day===day()?'今天':e.day.slice(5)}</small></div>`).join('')||'<p class="sub">还没有成果，练习后记下第一条吧。</p>'}</div>
    </section>`}`
  $('renameNode').onclick = () => inlineName(selected, {inspector:true})
  SkillLab.bindInlineUsage(skill)
  $('editNode').onclick = () => editNode(selected)
  if (!isRoot) $('deleteNode').onclick = () => deleteNode(selected)
  for (const button of panel.querySelectorAll('[data-peer]')) {
    button.onclick=()=>openPeer(selected,button.dataset.peer)
  }
  function chooseStatus(target,event) {
    if (target===state) return
    let message='已切换为「'+states[target]+'」'
    if (target==='done') {
      const opened=SkillTree.master(skills,progress,skill.id)
      if (opened.length) message+=' · 已解锁'+opened.length+'项后续技能'
    } else {
      SkillTree.setStatus(skill,progress,target)
    }
    save(message+' · 可撤销')
    if (event.detail===0) panel.querySelector('[data-status][aria-pressed=true]').focus({preventScroll:true})
  }
  for (const button of panel.querySelectorAll('[data-status]')) {
    button.onclick=event=>chooseStatus(button.dataset.status,event)
  }
  if ($('unlock')) $('unlock').onclick=()=>{
    if (SkillTree.unlock(skill,progress)) save('已解锁「'+skill.name+'」 · 可撤销')
  }
  if (hasPractice) $('start').onclick = () => practice(true)
  if ($('add')) $('add').onclick = () => practice(false)
  if ($('master')) $('master').onclick=event=>chooseStatus('done',event)
}
