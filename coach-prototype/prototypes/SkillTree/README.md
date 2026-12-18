# 科技树 · 代码分类

桌面测试版的入口是 [index.html](index.html)。脚本按功能放在下列目录，页面通过相对路径依次加载。移动原型时请保留整个目录。

| 要改的功能 | 目录 | 从哪里开始 |
| --- | --- | --- |
| 核心树、子树和层级 | [hierarchy](hierarchy/) | [核心树与预览](hierarchy/core-tree.js) · [子树、展开和返回路径](hierarchy/branches.js) |
| 节点和学习规则 | [nodes](nodes/) | [编辑与搜索窗口](nodes/editor.js) · [增删改查和依赖校验](nodes/library.js) · [学习状态](nodes/tree.js) |
| 画布上的操作 | [canvas](canvas/) | [拖动、连线与布局](canvas/canvas.js) · [多选与框选](canvas/selection.js) · [右键菜单](canvas/context-menu.js) |
| AI 技能库 | [ai](ai/) | [按目标生成整树](ai/tree-plan.js) · [校订后的网页应用路线](ai/web-example.js) · [发散与用途生成](ai/skill-lab.js) · [离线示例](ai/skill-bank.js) · [本机 DeepSeek 接口](ai/deepseek.py) |
| 练习和教练 | [practice](practice/) | [计时与历史](practice/session.js) · [练习统计](practice/practice.js) · [精力选项与建议](practice/coach.js) |
| 数据 | [data](data/) | [示例树](data/example.js) · [本地存储、默认树和撤销](data/storage.js) |
| 页面和视觉 | [ui](ui/) | [初始化和切换画布](ui/app.js) · [右侧详情](ui/details.js) · [样式](ui/style.css) · [图标](ui/icons.js) · [背景](ui/landscape.js) |

[返回原型目录](../README.md) · [查看交互说明](../UI/README.md)
