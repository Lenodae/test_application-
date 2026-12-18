# 教练系统测试

在 `coach-prototype/` 目录执行以下命令。只使用虚构数据。

## 科技树原型

- 运行 `node tests/UI/tree-plan.cjs` 验证整树生成、离线预览、异常数据、创建、撤销和刷新。使用模拟响应。运行 `node --test tests/SkillTree/tree-plan.test.cjs` 检查中间步骤、衔接理由和唯一交付目标。

- 运行 `node tests/UI/extend.cjs` 验证从根节点和未解锁节点连续延伸、独立状态、整理、标注、断开和撤销。

- 运行 `node tests/UI/core-node.cjs` 验证每层唯一核心、替换与取消、共享根、删除与撤销、刷新和缩放比例。

- 运行 `node tests/UI/empty-nodes.cjs` 检查临时节点、留空确认、清理范围与整批撤销。

- 运行 `node tests/UI/node-focus.cjs` 检查打开画布、悬停连线、单击查看、清除选择，以及未选中节点时的框选和技能库。

- 运行 `node tests/UI/shared-root.cjs` 验证子树共享根节点、改名、状态、进度、连线、分离、删除与撤销。
- 运行 `node tests/UI/start-tree.cjs` 验证从节点直接建树、图钉和空白处右键设置默认首页、恢复平移与缩放、取消和删除后的回退。
- 运行 `node tests/UI/core-preview.cjs` 检查卡片预览、展开用途、收起、切换、空树与明确进入画布。
- 运行 `node tests/UI/core-tree.cjs` 检查核心树折叠、五层导航、用途自动保存、模拟生成与撤销。
- 运行 `node tests/UI/branches.cjs` 检查原地展开、子树编辑、多层返回、挂接、独立、删除和撤销。

- 运行 `node tests/UI/selection.cjs` 检查点选、正反向框选、追加、取消、缩放和平移后的选区，以及技能库接收选区。

- 运行 `node tests/UI/skill-lab.cjs` 检查多选、技能发散、数量限制、用途保存、撤销与模拟响应。运行 `python3 -B tests/SkillTree/deepseek_test.py` 检查本机服务的请求和返回。两组测试都不调用收费模型。

- 在 `coach-prototype/` 目录运行 `node --test tests/SkillTree/*.test.cjs` 检查树与节点的增删改查、技能依赖和练习时间。只需要 Node.js。
- 若环境提供 Playwright 和 Chrome，可运行 `node tests/UI/prototype.cjs` 检查本地页面的桌面交互和右侧详情布局。测试使用独立浏览器上下文，测试结束后舍弃示例进度。
- 运行 `node tests/UI/connections.cjs` 检查画布拖放、连线方向、删除、撤销及位置保存。同样使用 Playwright 和 Chrome。
- 运行 `node tests/UI/peers.cjs` 检查平级技能拖动关联、列表选择、双向编辑、独立保存和撤销。
- 运行 `node tests/UI/core-menu.cjs` 验证核心树右键菜单、新增下一级、复用已有技能、本层添加、撤销和刷新。
- 运行 `node tests/UI/context-menu.cjs` 验证节点右键操作、菜单边界、撤销与键盘选择。
