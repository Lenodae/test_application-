# 本地版本归档

本目录用于存放自行构建的版本快照。公开仓库仅提供使用说明。

在工程根目录运行 `python3 scripts/release.py --prepare` 会更新 VERSION 和 Info.plist。接着重新构建、测试，并将该版本的实际预览保存为 `素材库/时钟类型/留白-版本号.png`。最后执行 `python3 scripts/release.py --notes '本次实际变更和验证结果'`。

归档脚本按当前版本生成本地副本，已有版本不会被覆盖。请勿将自动生成的快照或个人数据提交到公开仓库。
