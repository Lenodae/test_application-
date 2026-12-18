// Fictional examples. A branch opens a separate breakdown without granting mastery.
const exampleMaps = {
  talk: {name: '科研表达', start: 'chart', coreId: 'evidence', rows: [
    ['axes', 'groups', 'numbers'], ['chart', 'difference'],
    ['caption', 'evidence', 'question'], ['paper', 'defense']
  ]},
  office: {name: '办公自动化', start: 'files', coreId: 'reports', rows: [
    ['files', 'excel'], ['reports'], ['weekly', 'audit']
  ]},
  python: {name: 'Python 编程', start: 'read', coreId: 'read', parent: 'office', rows: [
    ['path'], ['read', 'write'], ['convert']
  ]}
}

const exampleSkills = [
  ['axes', '读懂坐标轴', 'axes', 45, [], '说清横纵轴各代表什么，检查单位和刻度，避免误读变化幅度。'],
  ['groups', '选出对比组', 'compare', 60, [], '找出两组可比较的数据，说清它们之间只有哪个条件不同。'],
  ['numbers', '提取关键数字', 'target', 45, [], '从图中挑出最能支持结论的两个数字，标明它们的单位。'],
  ['chart', '一句话讲清图表', 'chart', 180, ['axes','groups'], '用一句话说清谁和谁相比、发生了什么变化，让听众一眼看懂图表的重点。'],
  ['difference', '解释数据差异', 'trend', 120, ['groups','numbers'], '算出两组数据相差多少，再用听众熟悉的尺度解释这个差距。'],
  ['caption', '写好图注', 'pen', 90, ['chart'], '用简短的图注补齐对象、条件和结论，让读者离开正文也能读懂这张图。'],
  ['evidence', '用证据支撑结论', 'layers', 180, ['chart','difference'], '把图中最有力的一组对比放在结论后面，解释它为什么能支持你的判断。'],
  ['question', '回应数据追问', 'chat', 90, ['difference'], '预想一个关于数据差异的追问，试着用图中的数字作答。'],
  ['paper', '写清论文结果', 'file', 240, ['caption','evidence'], '把图注、关键数字和结论组织成一段完整的论文结果。'],
  ['defense', '讲好答辩图表', 'mic', 240, ['evidence','question'], '用一分钟讲清图表的结论与依据，再回答一个听众的问题。'],
  ['files', 'Python 文件处理', 'code', 240, [], '用 Python 读写文件并整理成统一的格式。可展开查看具体的练习步骤。','python'],
  ['excel', 'Excel 操作', 'table', 180, [], '梳理表格字段，用筛选和公式检查数据。'],
  ['reports', '批量整理报表', 'layers', 180, ['files','excel'], '组合文件处理与表格操作，试着把多个同类文件合并为一张报表。'],
  ['weekly', '生成周报', 'file', 120, ['reports'], '从汇总表中提取本周数据，生成一份可复用的周报。'],
  ['audit', '核对异常数据', 'target', 120, ['reports'], '找出报表中缺失或异常的数字，并定位它来自哪份文件。'],
  ['path', '定位文件', 'target', 30, [], '从文件夹里找到指定文件，并写出它的路径。'],
  ['read', '读取文件', 'file', 60, ['path'], '读入一个 CSV 文件，打印表头并检查行数。'],
  ['write', '写入文件', 'pen', 60, ['path'], '把一组数据写到新文件，再打开检查内容。'],
  ['convert', '转换文件格式', 'code', 90, ['read','write'], '读入一份 CSV 文件，导出为指定格式并检查内容。']
].map(([id, name, icon, estimate, requires, why, branch]) =>
  ({id, name, icon, estimate, requires, why, branch}))

// These rationales belong only to the fresh example graph.
for (const [from,to,kind,reason] of [
  ['axes','chart','基础','先读出横纵轴的含义和单位，才能用一句话准确描述图中的变化。'],
  ['groups','chart','基础','先确定在比较哪两组，再说清谁比谁高、差多少。'],
  ['groups','difference','基础','先选出条件可比的两组，才能判断差异可能来自哪里。'],
  ['numbers','difference','应用','用提取出的两个数计算差值，再解释这个差值意味着什么。'],
  ['chart','caption','应用','把口头讲图时提炼的一句话写进图注，再补上对象和单位。'],
  ['chart','evidence','进阶','先说清观察到的现象，再判断这张图究竟能支持什么结论。'],
  ['difference','evidence','组合','把差值和图中趋势放在一起，说明结论有多少数据支持。'],
  ['difference','question','应用','听众问差距有多大时，用算过的差值和参照组回答。'],
  ['caption','paper','组合','把图注中的对象、条件和单位带入结果段，让读者能对照原图。'],
  ['evidence','paper','应用','用已经核对过的证据写结果段，让每个结论都有数字支撑。'],
  ['evidence','defense','组合','先选定支持结论的关键证据，再安排一分钟答辩的讲述顺序。'],
  ['question','defense','应用','把练过的追问带入模拟答辩，练习被打断后如何回到主线。'],
  ['files','reports','组合','用 Python 逐个读取文件，把每份表的数据交给汇总步骤。'],
  ['excel','reports','组合','统一各表的列名与单位，让不同文件中的同类数据能合并。'],
  ['reports','weekly','应用','从汇总表里筛出本周记录，就能生成每周需要的指标。'],
  ['reports','audit','进阶','先看懂汇总结果，再沿着原始行追查重复项和缺失值。'],
  ['path','read','基础','把找到的文件路径传给读取函数，程序才能打开指定的表格。'],
  ['path','write','应用','用文件夹路径和新文件名拼出保存位置，避免覆盖原件。'],
  ['read','convert','组合','先把 CSV 文件读成一行行数据，才能调整各列并转换格式。'],
  ['write','convert','组合','把转换后的数据按目标格式写入新文件，完成格式转换。']
]) {
  const skill=exampleSkills.find(s=>s.id===to)
  skill.relations ??= {}
  skill.relations[from]={kind,reason}
}

function demo(today, earlier) {
  return {
    mastered: ['axes','groups','numbers','excel','path','read'],
    entries: [
      ['chart', today, 25, '一分钟讲图练习', 'mic'],
      ['chart', earlier, 55, '第一次图表分析', 'file'],
      ['numbers', earlier, 40, '柱状图中的关键数值'],
      ['groups', earlier, 60, '两组数据的对比说明'],
      ['axes', earlier, 45, '标出两条轴的单位'],
      ['files', earlier, 65, '整理文件名'],
      ['excel', earlier, 150, '表格筛选与汇总'],
      ['read', earlier, 50, '读取示例 CSV'],
      ['path', earlier, 25, '文件路径练习']
    ].map(([id, day, minutes, note, icon]) => ({id, day, minutes, note, icon}))
  }
}
if (typeof module !== 'undefined') module.exports = {maps:exampleMaps, skills:exampleSkills, demo}
