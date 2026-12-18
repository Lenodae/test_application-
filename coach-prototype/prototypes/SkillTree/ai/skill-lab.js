// Selection and generated drafts are transient. Only confirmed edits enter the tree.
const SkillLab=(()=>{
  let generation=0
  const chosen=NodeSelection.ids
  let connection=null, request=null, results=[]
  const source=()=>connection?'DeepSeek':'离线示例'
  function cancel() {
    generation++
    request?.abort()
    request=null
  }
  function connect(code) {
    const match=/^(\d{1,5}):([a-f0-9]{32})$/.exec(code.trim())
    if(!match || +match[1]<1024 || +match[1]>65535) return false
    connection={port:match[1],token:match[2]}
    return true
  }
  async function send(body) {
    if (!connection) throw Error('请先连接本机 DeepSeek 服务。')
    const {action}=body
    const controller=new AbortController()
    request=controller
    const timeout=setTimeout(()=>controller.abort(),action==='tree'?120000:60000)
    try {
      const response=await fetch('http://127.0.0.1:'+connection.port+'/skills',{
        method:'POST',signal:controller.signal,credentials:'omit',redirect:'error',
        headers:{'Content-Type':'application/json','X-Skill-Token':connection.token},
        body:JSON.stringify(body)
      })
      const data=await response.json()
      if(!response.ok) throw Error(data.error || '连接失败')
      if(action==='tree') return data
      if(action==='usage' && typeof data.usage==='string' && data.usage.trim()) return data.usage.trim().slice(0,500)
      if(action==='expand' && Array.isArray(data.items)) return data.items.filter(item=>item && typeof item==='object')
      throw Error('未收到有效建议，请重试。')
    } catch(error) {
      if (controller.signal.aborted) throw Error('请求已取消或超时。')
      if (error instanceof TypeError) throw Error('无法连接本机服务，请检查终端窗口和连接码。')
      throw error
    } finally {
      clearTimeout(timeout)
      if(request===controller) request=null
    }
  }
  async function generate(action,skills,count) {
    if (!connection) {
      if(action==='usage') return SkillBank.explain(skills[0])
      return SkillBank.suggest(skills).map(([name,usage])=>({name,usage}))
    }
    return send({action,count,names:skills.map(s=>s.name)})
  }
  function settings() {
    modal('技能库设置',`<form id="aiSettings">
      <p>默认使用离线示例。若要使用 DeepSeek，请在项目的 scripts 目录双击「启动技能库.command」，在终端输入密钥。</p>
      <label>终端显示的连接码<input id="pairCode" autocomplete="off" type="password" placeholder="请勿在此输入 API 密钥" required></label>
      <p>技能发散会发送所选技能名称和数量要求。「AI 写用途」只发送正在编辑的节点名称。模型调用可能产生费用。刷新后恢复离线模式。</p>
      <div class="choice"><button class="secondary" type="button" id="offline">使用离线示例</button>
      <button class="secondary">启用 DeepSeek</button></div></form>`)
    function apply(value) {
      connection=value
      dialog.close()
      $('pairCode').value=''
      refresh()
    }
    $('offline').onclick=()=>apply(null)
    $('pairCode').oninput=()=>$('pairCode').setCustomValidity('')
    $('aiSettings').onsubmit=e=>{
      e.preventDefault()
      if(!connect($('pairCode').value)) {
        $('pairCode').setCustomValidity('请填写终端显示的临时连接码')
        return $('pairCode').reportValidity()
      }
      apply(connection)
    }
  }
  async function usageText(title) {
    if (!title || /^未命名节点(?:\s*\d+)?$/.test(title)) {
      throw Error('先给节点起个具体的名字，例如「用 Python 汇总表格」。')
    }
    const value=await generate('usage',[{name:title}],1)
    if (!value) throw Error('没有匹配的离线示例。可以直接填写，或在「AI 技能库」的设置中启用 DeepSeek。')
    return value
  }
  function bindInlineUsage(skill) {
    const input=$('inlineUsage'), button=$('writeUsage'), note=$('usageStatus')
    input.value=skill.why || ''
    button.querySelector('span').textContent=connection?'AI 生成 · DeepSeek':'生成用途 · 离线示例'
    let editing=false, revision=0
    input.oninput=()=>{
      revision++
      note.hidden=true
      skill.why=input.value
      // Keep the caret in place and group one editing session into a single undo.
      save('',!editing,false)
      editing=true
    }
    input.onblur=()=>{editing=false}
    button.onclick=async()=>{
      cancel()
      const version=generation, name=skill.name, before=revision
      button.disabled=true
      note.hidden=false
      note.textContent='正在生成用途说明…'
      try {
        const value=await usageText(name)
        if (version!==generation || !input.isConnected || CoreTree.active) return
        if (before!==revision || name!==skill.name || dialog.open) {
          note.textContent='内容已变动，保留你的修改。'
          note.hidden=false
          return
        }
        if (value!==input.value) {
          skill.why=input.value=value
          save('已填入用途说明 · 可撤销',true,false)
        }
        input.focus()
        note.hidden=true
      } catch(error) {
        if (version===generation && before===revision) note.textContent=error.message
      } finally {
        button.disabled=false
        if (version!==generation) note.hidden=true
      }
    }
  }
  function bindUsage() {
    const name=$('name'), input=$('description'), explain=$('explainNow')
    const draft=$('usageDraft'), note=draft.querySelector('p'), apply=$('applyUsage')
    explain.querySelector('span').textContent=connection?'AI 写用途 · DeepSeek':'生成用途 · 离线示例'
    const show=text=>{
      draft.hidden=false
      note.textContent=text
      apply.hidden=true
    }
    const insert=value=>{
      input.value=value
      draft.hidden=true
      input.focus()
    }
    // Edits and late responses belong to this editor and this name only.
    let version
    const discard=()=>{
      if (version===generation) cancel()
      draft.hidden=true
      explain.disabled=false
    }
    name.oninput=discard
    dialog.addEventListener('close',discard,{once:true})
    explain.onclick=async()=>{
      const title=name.value.trim()
      cancel()
      version=generation
      const current=version
      const valid=()=>current===generation && input.isConnected && dialog.open
      explain.disabled=true
      show('正在起草用途说明…')
      try {
        const value=await usageText(title)
        if (!valid()) return
        if (!input.value.trim()) return insert(value)
        if (input.value.trim()===value) return show('这段建议与已有说明相同。')
        show(value)
        apply.hidden=false
        apply.onclick=()=>insert(value)
      } catch(error) {
        if (valid()) show(error.message)
      } finally {
        if (valid()) explain.disabled=false
      }
    }
  }
  function reset() {
    cancel()
    results=[]
  }
  function refresh() {
    reset()
    $('labSource').textContent=source()+' · 设置'
    NodeSelection.showChips($('labPicked'))
    $('labCount').textContent='已选 '+chosen.size+' 项'
    $('labUsage').hidden=chosen.size!==1
    $('labSuggestions').replaceChildren()
    updateCommit()
    const count=$('labLimit')
    $('labGenerate').disabled=chosen.size<2 || !count.value || !count.checkValidity()
    $('labGenerate').textContent=connection?'用 DeepSeek 发散':'技能发散'
    $('labNote').textContent=chosen.size<2?'请在画布上至少选两项技能。':
      !count.value || !count.checkValidity()?'数量上限为 1 到 5 之间的整数。':
      connection?'仅发送所选技能名称，按 DeepSeek 用量计费。':'当前使用离线示例，不调用 AI。'
  }
  async function expand() {
    const limit=Number($('labLimit').value)
    if(chosen.size<2 || !Number.isInteger(limit) || limit<1 || limit>5) return
    refresh()
    const version=generation, button=$('labGenerate')
    button.disabled=true
    $('labNote').textContent='正在推导下一步技能…'
    try {
      const raw=await generate('expand',[...chosen].map(byId),limit)
      if(version!==generation) return
      results=SkillBank.candidates(raw,Library.canvasMembers(db,mapId),limit)
      $('labNote').textContent=results.length ? source()+' · 加入后，所选技能会连到新节点。':
        connection?'没有新的候选，请尝试其他组合。':'没有匹配的离线示例。请连接 DeepSeek 或按目标生成整棵树。'
      $('labSuggestions').innerHTML=results.map(({name,usage},i)=>
        `<label><input type="checkbox" value="${i}"><span><strong>${escapeText(name)}</strong><small>${escapeText(usage)}</small></span></label>`).join('')
      updateCommit()
    } catch(error) {
      if(version===generation) $('labNote').textContent=error.message
    } finally {button.disabled=false}
  }
  const checked=()=>[...$('labSuggestions').querySelectorAll(':checked')].map(el=>results[el.value])
  function updateCommit() {
    const count=checked().length
    const total=results.length, all=$('labSelectAll')
    $('labSelection').hidden=$('labCommit').hidden=!total
    all.checked=total>0 && count===total
    all.indeterminate=count>0 && count<total
    $('labSelectText').textContent=all.checked?'取消全选':'全选'
    $('labSelectedCount').textContent='已选 '+count+' / '+total+' 项'
    $('labCommit').disabled=!count
    $('labCommit').textContent=count?'加入科技树（'+count+'）':'选择要加入的技能'
  }
  function commit() {
    const items=checked()
    if(!items.length) return
    const requires=[...chosen], parents=requires.map(id=>points[id])
    const center=parents.reduce((s,p)=>s+p.x,0)/parents.length
    const below=Math.max(...parents.map(p=>p.y))+180
    const occupied=positions()
    const ids=items.map(({name,usage},i)=>{
      const id='node-'+crypto.randomUUID()
      Library.putNode(db,mapId,id,{name,why:usage,estimate:null,requires:[...requires]})
      for(const parent of requires) Library.describeRelation(byId(id),parent,{kind:'组合',reason:''})
      occupied[id]=freePlace({x:center+(i-(items.length-1)/2)*190,y:below},null,occupied)
      return id
    })
    if(maps[mapId].positions) maps[mapId].positions=occupied
    selected=ids[0]
    panel.scrollTop=0
    remember({zoom,dx,dy})
    save('已加入 '+ids.length+' 项技能 · 可撤销',false)
    fit()
    rememberStartView()
  }
  function open() {
    panel.innerHTML=`<div id="lab">
      <div class="line"><h2>${icon('spark',21)}技能发散</h2><button id="exitLab" class="square" aria-label="退出技能发散">${icon('close')}</button></div>
      <button class="secondary" id="labTree">${icon('tree',17)}按目标生成整棵树</button>
      <p>单击节点或拖动框选，按住 Shift 拖动可追加。</p>
      <div class="line"><h3 id="labCount"></h3><button id="labSource" class="inline"></button></div>
      <div id="labPicked" class="chips selectedSkills"></div>
      <button class="inline" id="labUsage">${icon('book',16)}编辑这项技能的用途</button>
      <label class="line">最多生成几项<input id="labLimit" type="number" min="1" max="5" step="1" value="3" required></label>
      <button id="labGenerate" class="primary"></button>
      <small id="labNote" role="status"></small>
      <div class="line" id="labSelection" hidden>
        <label><input type="checkbox" id="labSelectAll" aria-controls="labSuggestions"><span id="labSelectText">全选</span></label>
        <small id="labSelectedCount" aria-live="polite"></small>
      </div>
      <div id="labSuggestions"></div>
      <button id="labCommit" class="primary" hidden></button>
    </div>`
    $('exitLab').onclick=NodeSelection.close
    $('labTree').onclick=()=>TreePlan.open()
    $('labUsage').onclick=()=>editNode([...chosen][0],true)
    $('labSource').onclick=settings
    $('labLimit').oninput=refresh
    $('labGenerate').onclick=expand
    $('labSelectAll').onchange=event=>{
      for (const item of $('labSuggestions').querySelectorAll('input')) item.checked=event.target.checked
      updateCommit()
    }
    $('labSuggestions').onchange=updateCommit
    $('labCommit').onclick=commit
    refresh()
  }
  return {open,reset,refresh,bindUsage,bindInlineUsage,connect,cancel,get connected(){return !!connection},
    generateTree:(goal,level,count)=>send({action:'tree',goal,level,count})}
})()
