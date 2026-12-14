# 留白 1.51

[Sources](Sources/) 负责窗口、菜单和本地保存。[Web](Web/) 提供圆盘、倒计时与任务界面。[Diagnostics](Diagnostics/) 编译成可独立运行的自检程序。

## 开发入口

- 修改窗口行为，先看 [Sources/main.swift](Sources/main.swift)。
- 修改圆盘或计时交互，先看 [attention-timer.html](../创意喵/预览/attention-timer.html)。构建时会重新生成 Web 目录中的页面和业务脚本。
- 修改原生通信或 Mac 样式，可以直接编辑 [native-bridge.js](Web/native-bridge.js) 和 [native.css](Web/native.css)。
- 增加独立检查，放入 [Tests](Tests/)。构建工具和导出预览的脚本在 [scripts](scripts/)。

请从[工程根目录](../)运行 `bash Mac小组件/build.sh`。构建脚本会读取上层的界面源文件，生成图标并签名。验证范围见[验证清单](验证清单.md)。
