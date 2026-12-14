# 构建与发布工具

以下命令从仓库根目录运行。

- `python3 tools/prepare_web.py` 从 [src/Preview](../src/Preview/) 生成 [src/Web](../src/Web/) 中的界面与业务脚本。
- `bash build.sh` 调用 [GenerateIcon.swift](GenerateIcon.swift) 等工具，构建主应用和自检工具，并执行本机签名。
- `export_*.cjs` 使用 Playwright 生成模拟场景预览，部分脚本保留了对应版本的文件名。建议在临时副本里运行，以免覆盖已有预览。

## 本地归档

准备下一版时先执行 `python3 tools/release.py --prepare`，它会更新 VERSION 和 src/Info.plist。构建和测试完成后将该版本的预览图放在 `assets/留白-版本号.png`，再执行 `python3 tools/release.py --notes '填写本版实际改动和验证结果'`。

当前版本可直接使用已有的对应预览归档。归档保存在本机的 releases 目录，已有快照不会被覆盖。分析测试生成的模拟数据写入 output 目录。
