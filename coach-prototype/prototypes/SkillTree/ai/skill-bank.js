// Offline examples for the desktop prototype. These do not call a model.
const SkillBank = (() => {
  const examples = [
    [/Python|脚本|编程/i,'适合把重复操作写成可重用的程序。例如，每周自动读取多个文件，检查缺失值并汇总成一张表。'],
    [/Excel|表格|报表/i,'适合整理、核对和汇总记录。例如，把各部门的月度明细放在一起，找出重复项和异常变化。'],
    [/坐标轴/,'用来判断图里比较的对象、单位和范围。看一张增长图时，先检查纵轴是否从零开始，避免误读变化幅度。'],
    [/对比组/,'用来选择公平的比较对象。评估一次改版时，可以先找出时间段和用户构成相近的两组。'],
    [/差异|关键数字/,'用来说明变化有多大。比如周会上，把“增长很快”换成具体的差值和比较基准。'],
    [/图表|讲图|图注|答辩/,'适合论文答辩和工作汇报。面对一张复杂的图，先告诉听众最值得关注的趋势，再指出证据在哪里。'],
    [/证据|论文|结论|追问/,'适合写研究结果或回应质疑。把每条结论对应到具体数据，并说明证据能支持到哪一步。'],
    [/读取|写入|文件|CSV/i,'适合把分散的文件接入同一条处理流程。例如，将多份 CSV 读入、检查列名，再把结果另存为一份清单。'],
    [/英语|英文|口语/,'适合阅读外文资料和跨语言交流。例如，读懂一份英文说明后，用自己的话给同事演示操作步骤。'],
    [/写作|表达|演讲/,'适合把复杂信息传达给特定读者。例如，用一段简短说明让第一次接触项目的人知道下一步该做什么。']
  ]
  function explain(skill) {
    const example=examples.find(([pattern])=>pattern.test(skill.name))
    if (example) return example[1]
    if (skill.why?.trim()) return skill.why.trim()
    return ''
  }

  const chart=[
    ['制作一页数据简报','先用一句话归纳趋势，再用关键差值支撑判断，让读者快速决定下一步。'],
    ['定位图表中的异常变化','先找出偏离趋势的区间，再对照各组数据，标出最需要核查的变化。'],
    ['向非专业听众解释结果','用熟悉的事物类比图中的差距，再指出对应的数据位置，检验听众是否听懂。'],
    ['核查图表是否误导读者','检查标题与图中趋势是否一致，再核对单位、基准和差值，修正夸大的表述。'],
    ['主持数据复盘','用图表概括变化，比较备选解释，并列出下一轮需要验证的问题。']
  ]
  const tables=[
    ['自动合并多份工作簿','逐个读取表格，统一列名、日期和单位，输出可直接筛选的汇总表。'],
    ['自动核对两张明细表','按编号匹配记录，将金额不符、缺行或重复的条目写到单独的核对表。'],
    ['生成带图表的周报','用脚本计算每周变化，再把结果写入带有图表和格式的表格模板。'],
    ['编写表格质量检查器','批量识别空值、异常日期和错误公式，把问题位置标注到原始行。'],
    ['按部门拆分报表','按部门筛选同一张总表，用脚本分别生成各部门的文件和汇总目录。']
  ]
  const files=[
    ['批量转换数据格式','定位输入目录，逐个读入文件，按统一格式写出副本。'],
    ['合并多个数据文件','读取同一目录中的多份数据，按字段合并并记录每一行的来源。'],
    ['做一份文件备份清单','遍历指定位置，把文件名、大小和修改日期写入清单，方便检查遗漏。'],
    ['批量清洗文本','从源文件读取文本并统一编码和换行，写入新目录，保留原件。'],
    ['核对文件迁移结果','按路径配对新旧文件，比较内容并输出核对报告。']
  ]

  function suggest(sources) {
    const names=sources.map(s=>s.name)
    const all=pattern=>names.every(n=>pattern.test(n))
    const has=pattern=>names.some(n=>pattern.test(n))
    if(all(/表格|报表|Python|Excel|脚本|编程|自动化/i) && has(/编程|脚本|Python/i) && has(/表格|Excel|报表/i)) return tables
    if(all(/图|论文|汇报|数据|对比|坐标轴|差异|数字|证据|结论|追问|答辩/)) return chart
    if(all(/文件|读取|写入|CSV|路径/i)) return files
    return []
  }

  function candidates(items,existing,limit) {
    const seen=new Set(existing.map(s=>s.name.trim().toLowerCase()))
    const result=[]
    for(const item of items) {
      const name=typeof item.name==='string'?item.name.trim().slice(0,60):''
      const usage=typeof item.usage==='string'?item.usage.trim().slice(0,500):''
      if (!name || !usage || seen.has(name.toLowerCase())) continue
      result.push({name,usage})
      seen.add(name.toLowerCase())
      if(result.length>=limit) break
    }
    return result
  }
  return {explain,suggest,candidates}
})()
if (typeof module!=='undefined') module.exports=SkillBank
