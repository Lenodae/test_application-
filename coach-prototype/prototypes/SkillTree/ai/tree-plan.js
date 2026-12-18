// Model output is untrusted. Only array indices are accepted as references.
// Every earlier step must contribute to the final deliverable.
const TreePlan=(()=>{
  const defaultGoal='从零开始做出可使用的网页应用'
  function validate(data,limit) {
    function field(s,max,min=1) {
      if (typeof s!=='string' || s.trim().length<min || s.trim().length>max) throw Error('步骤缺少内容或过长，请重新生成。')
      return s.trim()
    }
    const title=field(data?.title,60)
    if (!Array.isArray(data.nodes) || data.nodes.length<5 || data.nodes.length>limit) throw Error('节点数量不符合要求，请重新生成。')
    const names=new Set(), depths=[], used=new Set()
    const nodes=data.nodes.map((node,i)=>{
      const name=field(node?.name,60)
      const key=name.toLowerCase().replace(/\s/g,'')
      if (names.has(key) || /^(未命名|节点\d|技能\d)|^(综合实践|案例拆解|协作流程设计)$/.test(key)) throw Error('检测到重复或占位节点，请重新生成。')
      names.add(key)
      if (!Array.isArray(node.parents) || node.parents.length>3) throw Error('缺少有效的前驱列表，请重新生成。')
      const seen=new Set()
      const parents=node.parents.map(link=>{
        const from=link?.from
        if (!Number.isInteger(from) || from<1 || from>i || seen.has(from)) throw Error('存在重复、循环或无效连线，请重新生成。')
        seen.add(from)
        used.add(from)
        const kind=field(link.kind,10)
        if (!['基础','进阶','应用','组合'].includes(kind)) throw Error('学习关系类型无效，请重新生成。')
        return {from,kind,reason:field(link.reason,200,6)}
      })
      const depth=1+Math.max(0,...parents.map(p=>depths[p.from-1]))
      depths.push(depth)
      return {name,parents,depth,usage:field(node.usage,200,4),practice:field(node.practice,300,5),check:field(node.check,250,4)}
    })
    if (used.size!==nodes.length-1 || depths.at(-1)<3) {
      throw Error('路线缺少中间步骤或共同成果，请重新生成。')
    }
    return {title,nodes}
  }

  // Assemble in isolation so even a rejected graph cannot partially modify a tree.
  function build(plan,goal,library,uid) {
    const id='tree-'+uid(), tmp={maps:{},skills:[]}
    library.putTree(tmp,id,{name:plan.title,why:goal})
    const tree=tmp.maps[id]
    for (const step of plan.nodes) {
      const key='node-'+uid()
      const why=[step.usage,'练习 · '+step.practice,'验收 · '+step.check].join('\n\n')
      const requires=step.parents.map(p=>tmp.skills[p.from-1].id)
      library.putNode(tmp,id,key,{name:step.name,why,requires,estimate:null})
      const skill=tmp.skills.at(-1)
      skill.icon=requires.length>1?'layers':requires.length?'pen':'book'
      step.parents.forEach((link,i)=>library.describeRelation(skill,requires[i],link))
    }
    tmp.skills.at(-1).icon='target'
    library.setCore(tree,tmp.skills.at(-1).id)
    return {id,tree,nodes:tmp.skills}
  }

  function create(plan,goal) {
    const result=build(plan,goal,Library,()=>crypto.randomUUID())
    dialog.close()
    discardDraft()
    const {id,tree,nodes}=result
    maps[id]=tree
    skills.push(...nodes)
    mapId=id
    selected=null
    save('已创建「'+tree.name+'」 · 可撤销')
    fit()
  }
  function preview(plan,source,goal) {
    const {title,nodes}=plan
    const list=$('planSteps')
    list.innerHTML='<div class="line"><h3>'+escapeText(title)+'</h3><small>'+source+' · '+nodes.length+' 项</small></div>'
    for (let depth=1;depth<=nodes.at(-1).depth;depth++) {
      const group=nodes.filter(s=>s.depth===depth)
      const heading=document.createElement('h4')
      heading.textContent='第 '+depth+' 步'+(group.length>1?' · 可并行':'')
      list.append(heading)
      for (const step of group) {
        const row=document.createElement('details')
        const core=step===nodes.at(-1)
        row.open=core
        const e=escapeText
        row.innerHTML=`<summary>${core?'<b>★ 核心</b> ':''}${e(step.name)}</summary>
          <p>${e(step.usage)}</p><p>练习 · ${e(step.practice)}</p><p>验收 · ${e(step.check)}</p>
          ${step.parents.map(p=>`<p class="planReason">${e(nodes[p.from-1].name)} → ${e(p.kind)}<br>${e(p.reason)}</p>`).join('')}`
        list.append(row)
      }
    }
    $('planInput').hidden=true
    $('planReview').hidden=false
    $('planCreate').onclick=()=>create(plan,goal)
    dialog.scrollTop=0
  }
  function open() {
    SkillLab.cancel()
    modal('按目标生成科技树',`<form id="planInput">
      <label>想做出什么？<textarea rows="2" maxlength="300" id="planGoal" required></textarea></label>
      <div class="planOptions"><label>目前会什么？<input id="planLevel" maxlength="200" placeholder="零基础"></label>
      <label>最多几个节点<input id="planLimit" type="number" min="5" max="16" value="10" required></label></div>
      <details id="planSettings"><summary></summary>
        <p>双击项目 scripts 里的「启动技能库.command」，在终端输入密钥。这里只填终端显示的临时连接码。</p>
        <label>临时连接码<input type="password" autocomplete="off" id="planCode" placeholder="请勿输入 API 密钥"></label>
      </details>
      <small>仅发送目标、起点和数量上限。DeepSeek 按用量计费。预览后可创建独立树，已有树会保留。</small>
      <p id="planNote" role="status"></p>
      <button class="primary" id="planGenerate">${icon('spark')}用 DeepSeek 生成</button>
      <button class="inline" type="button" id="planExample">查看已生成的路线 · 从零上线任务清单</button>
    </form>
    <div id="planReview" hidden><div id="planSteps"></div>
      <div class="planFooter"><button class="secondary" id="planBack">返回修改</button>
      <button class="primary" id="planCreate">创建为新树</button></div>
    </div>`)
    const form=$('planInput'), note=$('planNote'), button=$('planGenerate'), settings=$('planSettings')
    const goal=$('planGoal'), code=$('planCode')
    goal.value=defaultGoal
    function sync() {
      settings.open=!SkillLab.connected
      settings.querySelector('summary').textContent=SkillLab.connected?'已填写连接码 · 更换连接':'连接本机 DeepSeek 服务'
    }
    sync()
    const close=()=>{
      SkillLab.cancel()
      code.value=''
      if (NodeSelection.inLab) SkillLab.refresh()
    }
    dialog.addEventListener('close',close,{once:true})
    $('planBack').onclick=()=>{
      $('planReview').hidden=true
      form.hidden=false
      note.textContent=''
      dialog.scrollTop=0
    }
    $('planExample').onclick=()=>preview(validate(WebExample,16),'DeepSeek · 已校订',defaultGoal)
    form.onsubmit=async event=>{
      event.preventDefault()
      const target=goal.value.trim(), level=$('planLevel').value.trim(), count=Number($('planLimit').value)
      if (!target) return note.textContent='请填写一个具体目标。'
      if ((code.value || !SkillLab.connected) && !SkillLab.connect(code.value)) {
        settings.open=true
        code.focus()
        return note.textContent='需要终端显示的临时连接码，未发起请求。'
      }
      code.value=''
      sync()
      const inputs=[...form.querySelectorAll('input,textarea,button')]
      inputs.forEach(el=>el.disabled=true)
      note.textContent='正在规划中间步骤并检查每条连线…'
      try {
        const data=await SkillLab.generateTree(target,level,count)
        if (dialog.open && form.isConnected) preview(validate(data,count),'DeepSeek',target)
      } catch (error) {
        if (form.isConnected) note.textContent=error.message
      } finally {
        inputs.forEach(el=>el.disabled=false)
      }
    }
    goal.focus()
    goal.select()
  }
  return {open,validate,build}
})()
if (typeof module!=='undefined') module.exports=TreePlan
