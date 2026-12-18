function practice(timed) {
  const skill=byId(selected)
  modal(skill.name,`<form id="practice">
    ${timed?`<p>${escapeText(skill.why)}</p>
      <div class="timer" id="timer">00:00</div>
      <button class="secondary" type="button" id="pause">暂停计时</button>
      <label>练习时长（分钟，可手动填写）
        <input id="duration" type="number" min="1" max="1440" step="1" required value="1"></label>`:''}
    <label>${timed?'练习成果（选填）':'添加练习成果'}
      <textarea id="note" rows="3" maxlength="300" ${timed?'':'required'} placeholder="记下这次做到了什么，或下次从哪里继续"></textarea></label>
    <small>示例进度仅保存在此浏览器。${timed?'不足一分钟按一分钟计。':''}</small>
    <button class="primary" type="submit">${timed?'结束并保存':'保存成果'}</button>
  </form>`)
  if (timed) {
    let start=Date.now(), elapsed=0, manual=false, paused=false
    const tick=()=>{
      const seconds=Math.floor((elapsed+(paused?0:Date.now()-start))/1000)
      $('timer').textContent=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
      if(!manual) $('duration').value=Math.max(1,Math.round(seconds/60))
    }
    $('duration').oninput=()=>manual=true
    $('pause').onclick=()=>{
      if(paused) start=Date.now()
      else elapsed+=Date.now()-start
      paused=!paused
      $('pause').textContent=paused?'继续计时':'暂停计时'
      tick()
    }
    const interval=setInterval(tick,250)
    dialog.addEventListener('close',()=>clearInterval(interval),{once:true})
  }
  $('note').oninput=()=>$('note').setCustomValidity('')
  $('practice').onsubmit=e=>{
    e.preventDefault()
    const note=$('note').value.trim()
    if (!note && !timed) {
      $('note').setCustomValidity('请填写成果内容')
      $('note').reportValidity()
      return
    }
    const time=timed?Number($('duration').value):0
    Practice.record(progress.entries,selected,day(),time,note)
    if (timed && statusOf(selected)!=='done') SkillTree.setStatus(skill,progress,'active')
    dialog.close()
    save(time?'已记录 '+minutes(time)+'练习':'已添加成果')
  }
}

$('history').onclick=()=>{
  modal('练习记录',!progress.entries.length ? '<p>还没有练习记录。</p>' : progress.entries.map(e=>`<button class="option" data-select="${e.id}">
    <span>${escapeText(byId(e.id).name)} · ${e.minutes?minutes(e.minutes):'添加成果'}</span>
    <small>${e.day} ${escapeText(e.note)}</small></button>`).join(''))
}
$('reset').onclick=()=>{
  modal('重置示例进度？',`<p>仅重置示例节点的学习状态和练习记录。保留你创建的树、节点和编辑内容。</p><button id="confirm" class="primary">重置示例进度</button>`)
  $('confirm').onclick=()=>{
    const initial=demo(day(),day(-1))
    const custom=id=>id.startsWith('node-')
    if (progress.unlocked) progress.unlocked=progress.unlocked.filter(custom)
    for (const id of Object.keys(progress.manualStates || {})) {
      if (!custom(id)) delete progress.manualStates[id]
    }
    progress.mastered=[...progress.mastered.filter(custom),...initial.mastered.filter(byId)]
    progress.entries=[...progress.entries.filter(e=>custom(e.id)),...initial.entries.filter(e=>byId(e.id))]
    dialog.close()
    if (maps.talk) switchMap('talk')
    save('已重置示例进度')
  }
}
