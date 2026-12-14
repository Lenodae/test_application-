# 留白 · Mac 桌面小组件

留白是一款 Mac 桌面悬浮计时器。写下当前任务，打开计时开关，用圆环查看今天还剩多少专注时间。任务和计时记录保存在本机。

**[下载 macOS 测试版](https://raw.githubusercontent.com/Lenodae/test_application-/main/liubai-test-v1.0-macos-arm64.zip)** · [图文手册](docs/media/readme.pdf) · [使用与自检](locales/zh-Hans.md) · [校验清单](SHA256SUMS)

公开测试版 V1.0 对应应用 **1.51**（构建 10051）。预编译安装包适用于搭载 Apple 芯片、运行 macOS 14 或更高版本的 Mac。使用本机签名，尚未经过 Apple 公证。

![留白 30 秒宣传片静音预览](docs/media/liubai-promo-preview.webp)

[下载有声宣传片（MP4）](https://raw.githubusercontent.com/Lenodae/test_application-/main/liubai-promo.mp4)

## 从源码构建

需要 macOS 14 或更高版本、Xcode Command Line Tools 和 Python 3.9 或更高版本。下载或克隆本仓库，在根目录执行以下命令。

```sh
bash build.sh
```

构建成功后，打开 `dist/` 就能看到「留白.app」和「留白自检.app」。只验证编译时无需启动应用。自行构建的版本与安装包使用相同的应用标识和本机数据目录。

## 项目导航

| 目录 | 用途 |
| --- | --- |
| [src](src/) | Mac 窗口、界面、计时逻辑和自检程序 |
| [tests](tests/) | 测试脚本、运行方式和验收记录 |
| [tools](tools/) | 生成界面、导出预览、构建图标和归档版本 |
| [assets](assets/) | 应用预览与构建素材 |
| [docs/media](docs/media/) | 六页手册与宣传片预览 |
| [locales](locales/) | 按语言整理的使用说明 |

[修改指南](CONTRIBUTING.md) · [已验证范围](tests/verification.md)
