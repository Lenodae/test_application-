# 留白 · 教练系统原型

在桌面浏览器中把学习目标拆成可练习的技能。每个节点写明用途、练习和验收标准，点连线可以查看下一步为什么需要它。

## 打开原型

下载并解压仓库，保留整个 `coach-prototype/` 目录。双击 [prototypes/SkillTree/index.html](prototypes/SkillTree/index.html) 即可运行。无需构建 Mac 小组件。练习和编辑记录保存在当前浏览器，换浏览器或移动文件后可能无法读取。

想看一棵完整的树，进入「核心树 → AI 生成科技树 → 查看已生成的路线」，选择「创建为新树」。这条已校订的网页应用路线可离线查看，包含 9 个节点和 11 条连线。

![从零上线任务清单的学习路线](docs/design/从零上线任务清单.png)

## 按目标生成新树

在 Mac 上双击 [启动技能库.command](scripts/启动技能库.command)，在本机终端输入自己的 DeepSeek API 密钥。也可以在本目录运行 `python3 prototypes/SkillTree/ai/deepseek.py`。保持终端打开，把临时连接码填入「AI 生成科技树」。请勿将密钥或连接码提交到仓库。

输入目标、起点和节点上限后再点击生成。模型按用量计费。预览满意后可创建为独立的树。刷新后需重新填写连接码，按 Control+C 可停止本机服务。

[模块导航](prototypes/README.md) · [桌面操作](prototypes/UI/README.md) · [代码位置](prototypes/SkillTree/README.md) · [运行测试](tests/README.md) · [验证范围](tests/verification.md)
