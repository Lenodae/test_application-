$('coach').onclick=()=>{
  const target = statusOf(selected)==='locked' ?
    maps[mapId].rows.flat().find(id=>statusOf(id)==='active') ||
    maps[mapId].rows.flat().find(id=>statusOf(id)==='ready') : selected
  const skill=byId(target)
  const shared=SkillTree.next(skills,target).length>1
  const ideas=target==='chart'?
    ['不看稿讲一分钟，请听众复述结论，再问他从哪里看出来的。','只写一句话，说明这两组数据的差别。写完就可以收工。']:
    [skill.why,'只练五分钟，记下最容易卡住的一步就可以收工。']
  ideas.push('今天先休息吧。下次从「'+skill.name+'」接着练。')
  modal('教练建议',`<p>今天的精力怎么样？</p>
    <div class="choice">${['充足','一般','很累'].map((n,i)=>`<button class="secondary" data-i="${i}">${n}</button>`).join('')}</div>
    <h3>${escapeText(skill.name)}</h3><p id="idea"></p>
    <div class="section sub">${shared?'这项能力能用在两条分支上，值得优先练。':target===selected?'根据你选中的技能调整今天的练习分量。':'先从当前分支里可以练习的技能开始。'}</div>
    <button class="primary" id="go">查看技能</button>`)
  const buttons=[...dialog.querySelectorAll('[data-i]')]
  function choose(i) {
    buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)))
    $('idea').textContent=ideas[i]
    $('go').textContent=i===2?'今天就到这里':'查看技能'
    $('go').onclick=()=>{ dialog.close(); if(i!==2) select(target) }
  }
  buttons.forEach((b,i)=>b.onclick=()=>choose(i))
  choose(1)
}
