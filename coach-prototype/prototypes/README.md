# 留白-教练系统 · 原型目录

[科技树入口](SkillTree/index.html) · [代码分类](SkillTree/README.md) · [桌面操作](UI/README.md)

下载并解压后，双击 `SkillTree/index.html`。保留整个 `SkillTree/` 目录，浏览器即可从本地加载所有脚本和样式。

## 按产品模块查找

六个目录对应项目的六个模块。当前测试版共用科技树页面，其他模块的说明会带你找到对应操作和代码。

| 模块 | 内容 |
| --- | --- |
| [SkillTree](SkillTree/) | 核心树、子树、技能节点与连线 |
| [Progress](Progress/) | 练习计时、记录和成果 |
| [Coach](Coach/) | 预设教练建议 |
| [Energy](Energy/) | 根据精力选择练习量 |
| [Storage](Storage/) | 本地保存、默认树和撤销 |
| [UI](UI/) | 操作指南、页面和样式 |

## 按改动找文件

| 想改什么 | 打开哪里 |
| --- | --- |
| 圆形节点的边框、光晕和文字 | [style.css](SkillTree/ui/style.css) 中的 `.orb`、`.node[aria-pressed=true]` 和 `.label`。图案在 [icons.js](SkillTree/ui/icons.js) |
| 节点大小、位置和连线 | [library.js](SkillTree/nodes/library.js) 的 `columns()` 对齐分支并为跨层连线留出空间。[canvas.js](SkillTree/canvas/canvas.js) 的 `drawMap()` 计算位置，`pathBetween()` 绘制直线箭头。[style.css](SkillTree/ui/style.css) 的 `#links` 控制线型和颜色 |
| 技能衔接与学习理由 | [index.html](SkillTree/index.html) 的 `#edgeInfo` 定义卡片，[canvas.js](SkillTree/canvas/canvas.js) 处理编辑，[library.js](SkillTree/nodes/library.js) 的 `describeRelation()` 保存每条连线的说明 |
| 平级关联 | [canvas.js](SkillTree/canvas/canvas.js) 的 `choosePeer()` 和 `openPeer()` 处理选择和连线。[library.js](SkillTree/nodes/library.js) 将双向关系单独保存在树的 `peers` 中。[details.js](SkillTree/ui/details.js) 显示右侧关联列表 |
| 多选和框选 | [selection.js](SkillTree/canvas/selection.js) 管理画布和技能库共用的选区。[canvas.js](SkillTree/canvas/canvas.js) 的 `updateMarquee()` 计算选框位置和框内节点 |
| 核心树 | [core-tree.js](SkillTree/hierarchy/core-tree.js) 汇总已有模块和子树，控制展开与收起。`togglePreview()` 负责卡片预览，只有「进入此层」按钮触发画布切换。 |
| 默认首页 | [树名旁的图钉](SkillTree/ui/app.js) 和 [画布右键菜单](SkillTree/canvas/context-menu.js) 共用 [storage.js](SkillTree/data/storage.js) 的 `toggleStart()`。默认树和画布视图与编辑记录分开保存。 |
| 子树根节点 | [library.js](SkillTree/nodes/library.js) 的 `canvasRows()` 和 `canvasMembers()` 将上层入口显示在子树中，`members()` 只返回本层所属技能。 |
| 内部层级 | [branches.js](SkillTree/hierarchy/branches.js) 负责展开、子技能列表和返回路径。[library.js](SkillTree/nodes/library.js) 负责添加、挂接与分离子树。 |
| AI 技能库 | [按目标生成整树](SkillTree/ai/tree-plan.js) 支持预览、校验与创建。[技能发散和用途](SkillTree/ai/skill-lab.js) 管理预览与确认。[离线示例](SkillTree/ai/skill-bank.js) 和 [DeepSeek 接口](SkillTree/ai/deepseek.py) 分开维护。[查看使用说明](UI/README.md#ai-技能库) |
| 节点用途说明 | [details.js](SkillTree/ui/details.js) 放置侧栏输入框。[skill-lab.js](SkillTree/ai/skill-lab.js) 的 `bindInlineUsage()` 负责自动保存与直接填入，`bindUsage()` 处理[编辑窗口](SkillTree/nodes/editor.js)的草稿预览。[library.js](SkillTree/nodes/library.js) 的 `mergeDescriptions()` 兼容旧说明与用途 |
| 顶栏按钮和右侧详情 | [index.html](SkillTree/index.html) 放顶栏按钮。[details.js](SkillTree/ui/details.js) 的 `renderDetails()` 生成右侧内容 |
| 直接改节点名 | [app.js](SkillTree/ui/app.js) 处理标题和画布名称的点击，[canvas.js](SkillTree/canvas/canvas.js) 的 `inlineName()` 负责输入、保存和取消 |
| 右键菜单 | [context-menu.js](SkillTree/canvas/context-menu.js) 处理卡片菜单、定位与键盘操作，画布菜单项在 [index.html](SkillTree/index.html) 的 `#skillCommands`。[core-tree.js](SkillTree/hierarchy/core-tree.js) 处理新建下一层的入口选择。 |
| 新建、编辑、删除和搜索 | 改表单字段或确认提示看 [editor.js](SkillTree/nodes/editor.js)。改数据规则、搜索范围或删除影响看 [library.js](SkillTree/nodes/library.js) |
| 学习状态和解锁 | [details.js](SkillTree/ui/details.js) 的 `learningStatus()` 显示四个状态按钮。[tree.js](SkillTree/nodes/tree.js) 的 `setStatus()` 保存选择，`status()` 判断当前状态，`unlock()` 记录自主解锁。[library.js](SkillTree/nodes/library.js) 的 `layout()` 负责分层和拒绝循环 |
| 初始数据和保存 | [example.js](SkillTree/data/example.js) 定义首次打开的示例。[storage.js](SkillTree/data/storage.js) 的 `loadLibrary()` 和 `save()` 读写当前浏览器的数据 |
| 背景和练习时长 | 背景在 [landscape.js](SkillTree/ui/landscape.js)。练习记录与统计在 [practice.js](SkillTree/practice/practice.js) |

改过示例后，可在新的浏览器配置中打开原型查看初始效果。原浏览器会优先加载已保存的内容。测试入口见 [tests/README.md](../tests/README.md)。
