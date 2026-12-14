# 测试

这里有 28 份以 `test_` 开头的测试和 3 份辅助脚本。以下命令均在 仓库根目录执行。规则测试使用 Node.js，验证时使用 Node.js 24。

## 不打开应用即可检查

```sh
node tests/test_countdown.cjs
node tests/test_journal.cjs
node tests/test_work_rest.cjs
```

## 界面检查

需要 Playwright 和 Chrome。可在已配置 Node.js 与 npm 的环境执行下列命令。安装依赖只用于浏览器测试。

```sh
npm install --no-save --package-lock=false playwright
python3 tools/prepare_web.py
PLAYWRIGHT_CHANNEL=chrome node tests/test_focus_limit_ui.cjs
```

`complete_test_checkin.cjs` 模拟每日问候，`open_local_state.cjs` 打开本地状态面板。分析样例检查 `verify_analysis_sample.cjs` 会将模拟数据和计算结果写到工程的 output 目录。

## 原生检查

先构建应用，再运行自检程序的内置测试。

```sh
dist/留白自检.app/Contents/MacOS/LiubaiDiagnostics --self-test
```

`test_shortcuts.swift` 使用模拟注册器。运行 `test_runtime_health.py` 时会启动多个隔离实例来模拟异常，仅在具备 macOS 桌面环境时使用。
