# 留白 · Mac 桌面小组件

**[打开完整工程](Mac桌面小组件/)** · [原生代码](Mac桌面小组件/Mac小组件/Sources/) · [界面代码](Mac桌面小组件/Mac小组件/Web/) · [测试](Mac桌面小组件/Mac小组件/Tests/) · [自检程序](Mac桌面小组件/Mac小组件/Diagnostics/) · [构建工具](Mac桌面小组件/Mac小组件/scripts/)

留白是一款 Mac 桌面悬浮计时器。写下当前任务，打开计时开关，用圆环查看今天还剩多少专注时间。任务和计时记录保存在本机。

[下载 macOS 测试版（ZIP）](https://raw.githubusercontent.com/Lenodae/test_application-/main/Mac%E5%B0%8F%E7%BB%84%E4%BB%B6/liubai-test-v1.0-macos-arm64.zip) · [阅读图文手册（PDF）](使用手册/readme.pdf) · [文件校验值](SHA256SUMS)

适用于搭载 Apple 芯片、运行 macOS 14 或更高版本的 Mac。公开测试版 V1.0 使用留白 **1.51（构建 10051）**，安装包更新于 2026 年 12 月 6 日。测试构建使用本机签名，尚未经过 Apple 公证。

## 工程与下载目录

构建时请下载或克隆整个仓库。需要 macOS 14 或更高版本、Xcode Command Line Tools 和 Python 3.9 或更高版本。在仓库根目录运行以下命令。

```sh
cd Mac桌面小组件
bash Mac小组件/build.sh
```

构建完成后，在 `Mac小组件/dist/` 查找主应用和自检工具。[查看项目结构与修改指南](Mac桌面小组件/项目结构与修改指南/)

[安装包目录](Mac小组件/) · [使用手册](使用手册/) · [素材库](素材库/)

```text
test_application-/
├── Mac桌面小组件/                1.51 可构建工程
│   ├── Mac小组件/                原生代码、界面、测试、自检与工具
│   ├── scripts/release.py        版本归档
│   ├── 创意喵/预览/             构建所需的界面源文件
│   ├── 素材库/
│   ├── 项目结构与修改指南/
│   ├── 版本管理区域/
│   ├── output/
│   ├── AGENTS.md
│   ├── README.md
│   └── VERSION
├── Mac小组件/                    安装包下载
│   ├── liubai-test-v1.0-macos-arm64.zip
│   └── README.md                 安装包内容与使用说明
├── 使用手册/
│   └── readme.pdf                六页图文手册
├── 素材库/
│   ├── preview.png               界面预览
│   ├── liubai-promo-preview.webp 静音预览
│   └── liubai-promo.mp4          有声宣传片
├── README.md                     本页
├── SHA256SUMS                    文件校验清单
├── liubai-test-v1.0-macos-arm64.zip  兼容原下载链接
└── liubai-promo.mp4              兼容原视频链接
```

根目录的 ZIP 和 MP4 与对应文件夹中的文件内容相同，只需下载一次。

## 给今天留点空

![留白 30 秒宣传片静音预览](素材库/liubai-promo-preview.webp)

[下载有声宣传片（MP4，30 秒）](https://raw.githubusercontent.com/Lenodae/test_application-/main/%E7%B4%A0%E6%9D%90%E5%BA%93/liubai-promo.mp4)

## 开始使用

解压后，将「留白.app」移入「应用程序」并打开。在暂停时输入任务，点击时间下方的开关开始或暂停计时。包内的 `readme.pdf` 是本版六页图文手册。「留白自检.app」可用于检查应用。

每天的专注预算默认在本地时间 07:00 刷新，可在「设置 → 每日刷新」里更改。点击任务下方的灰框可以查看记录和时间分布，点击右侧「+」可以补记已完成的专注时段。

![每日刷新设置，默认时间为早上七点](素材库/preview.png)
