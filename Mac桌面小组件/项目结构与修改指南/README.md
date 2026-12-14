# 从哪里修改

| 目标 | 入口 |
| --- | --- |
| 窗口与菜单 | [Sources/main.swift](../Mac小组件/Sources/main.swift) |
| 快捷键和窗口偏好 | [NativePreferences.swift](../Mac小组件/Sources/NativePreferences.swift) |
| 主界面与倒计时 | [attention-timer.html](../创意喵/预览/attention-timer.html) |
| 任务账本 | [task-journal.js](../创意喵/预览/task-journal.js) |
| 休息节奏 | [work-rest.js](../创意喵/预览/work-rest.js) |
| 网页与系统通信 | [native-bridge.js](../Mac小组件/Web/native-bridge.js) |
| 主程序健康记录 | [RuntimeHealth.swift](../Mac小组件/Sources/RuntimeHealth.swift) |
| 独立自检 | [Diagnostics/main.swift](../Mac小组件/Diagnostics/main.swift) |
| 测试 | [Tests](../Mac小组件/Tests/) |
| 构建 | [build.sh](../Mac小组件/build.sh) |
| 归档 | [release.py](../scripts/release.py) |

构建脚本从「创意喵/预览」生成 Mac小组件/Web 的界面副本。修改后运行 `bash Mac小组件/build.sh`，再对照[验证清单](../Mac小组件/验证清单.md)复查。
