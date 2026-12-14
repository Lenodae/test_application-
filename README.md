# 留白测试版 V1.0

留白是一款 Mac 桌面悬浮计时器。写下当前任务，打开计时开关，用圆环查看今天还剩多少专注时间。任务和计时记录保存在本机。

[下载 macOS 测试版（ZIP）](https://raw.githubusercontent.com/Lenodae/test_application-/main/liubai-test-v1.0-macos-arm64.zip) · [阅读 1.51 图文手册（PDF）](readme.pdf) · [文件校验值](SHA256SUMS)

## 应用目录

公开测试版 V1.0 对应应用 **1.51**。ZIP 下方列出解压后可见的内容。

```text
test_application-/
├── liubai-test-v1.0-macos-arm64.zip    安装包
│   ├── 留白.app                        主应用
│   ├── 留白自检.app                    自检工具
│   └── readme.pdf                      随包附带的图文手册
├── readme.pdf                          在线阅读的图文手册
├── preview.png                         界面预览
├── liubai-promo-preview.webp           宣传片静音预览
├── liubai-promo.mp4                    有声宣传片
├── README.md                           使用说明
└── SHA256SUMS                          文件校验清单
```

## 给今天留点空

![留白 30 秒宣传片静音预览：选定今天的专注时间，开始计时，给生活留点空。](liubai-promo-preview.webp)

[下载有声宣传片（MP4，30 秒）](https://raw.githubusercontent.com/Lenodae/test_application-/main/liubai-promo.mp4)

本次公开测试包使用留白 **1.51（构建 10051）**，更新于 2026 年 12 月 6 日。适用于 Apple 芯片 Mac，系统要求 macOS 14 或更高版本。测试构建使用本机签名，尚未经过 Apple 公证。

## 开始使用

解压后，将「留白.app」移入「应用程序」并打开。在暂停时输入任务，点击时间下方的开关开始或暂停计时。包内的 readme.pdf 是本版六页图文手册。「留白自检.app」可用于检查应用。

每天的专注预算默认在本地时间 07:00 刷新，可在「设置 → 每日刷新」里更改。点击任务下方的灰框可以查看记录和时间分布，点击右侧「+」可以补记已完成的专注时段。

![每日刷新设置，默认时间为早上七点](preview.png)
