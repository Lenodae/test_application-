# 留白 · Mac 桌面小组件

公开测试版 V1.0 对应应用 **1.51**（构建 10051）。这是可以在 macOS 上独立构建的工程。想直接使用应用，可以[下载安装包](https://raw.githubusercontent.com/Lenodae/test_application-/main/liubai-test-v1.0-macos-arm64.zip)或[阅读手册](../使用手册/readme.pdf)。

[打开源码](Mac小组件/) · [查看测试](Mac小组件/Tests/) · [查看验证结果](Mac小组件/验证清单.md) · [查找修改入口](项目结构与修改指南/)

## 在 Mac 上构建

需要 macOS 14 或更高版本、Xcode Command Line Tools 和 Python 3.9 或更高版本。请下载或克隆整个仓库，保留中文目录名。在仓库根目录执行以下命令。

```sh
cd Mac桌面小组件
bash Mac小组件/build.sh
```

成功后可在 `Mac小组件/dist/` 看到「留白.app」和「留白自检.app」。应用使用本机签名，未经过 Apple 公证。只需验证构建时，到这一步即可。运行自行构建的应用会使用相同的本机应用标识和数据目录。

## 工程目录

```text
Mac桌面小组件/
├── Mac小组件/
│   ├── Sources/            原生代码
│   ├── Web/                界面代码
│   ├── Tests/              测试代码
│   ├── Diagnostics/        自检程序
│   ├── scripts/            构建与导出工具
│   ├── 验收记录/
│   ├── build.sh
│   ├── Info.plist
│   ├── README.md
│   ├── 自检使用说明.md
│   └── 验证清单.md
├── scripts/
│   └── release.py          本地版本归档工具
├── 创意喵/                 构建所需的界面源文件
├── 素材库/                 图标与预览
├── 项目结构与修改指南/
├── 版本管理区域/           本地归档位置
├── output/                 测试输出说明
├── AGENTS.md
├── README.md
└── VERSION
```

## 运行测试

在本工程目录中执行 `node Mac小组件/Tests/test_countdown.cjs` 可检查倒计时规则。其他测试的依赖和运行方法见 [Tests](Mac小组件/Tests/)。

此目录只提供公开版本所需的工程文件。测试使用模拟数据，不附带个人记录、内部讨论或过往开发快照。
