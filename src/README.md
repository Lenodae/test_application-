# 从哪里修改

| 目标 | 入口 |
| --- | --- |
| 窗口与菜单 | [Sources/main.swift](Sources/main.swift) |
| 快捷键和窗口偏好 | [NativePreferences.swift](Sources/NativePreferences.swift) |
| 主界面与倒计时 | [attention-timer.html](Preview/attention-timer.html) |
| 任务账本 | [task-journal.js](Preview/task-journal.js) |
| 休息节奏 | [work-rest.js](Preview/work-rest.js) |
| 网页与系统通信 | [native-bridge.js](Web/native-bridge.js) |
| 主程序健康记录 | [RuntimeHealth.swift](Sources/RuntimeHealth.swift) |
| 独立自检 | [Diagnostics/main.swift](Diagnostics/main.swift) |
| 测试 | [Tests](../tests/) |
| 构建 | [build.sh](../build.sh) |
| 归档 | [release.py](../tools/release.py) |

构建脚本从 src/Preview 生成 src/Web 的界面副本。修改后运行 `bash build.sh`，再对照[验证清单](../tests/verification.md)复查。
