# 修改指南

在仓库根目录执行命令。每次改动先定位源文件，再运行相关检查。

## 修改界面

编辑 [src/Preview/attention-timer.html](src/Preview/attention-timer.html) 或同目录的业务脚本。执行 `python3 tools/prepare_web.py` 更新应用使用的 Web 副本。直接改动生成后的 index.html 会在下一次构建时丢失。Mac 专用样式和通信逻辑直接在 [src/Web](src/Web/) 维护。

## 提交前验证

- 用 `bash build.sh` 在 Mac 上构建。
- 用 `node tests/test_countdown.cjs` 检查倒计时，再按改动选择[其他测试](tests/)。
- 提交说明里写明用户可见的变化、已测试的场景和未覆盖的情况。
- 仅使用模拟数据。不要上传个人计时记录、内部说明、凭据、缓存和自检报告。

更多文件入口见[源码导航](src/README.md)，归档流程见[工具说明](tools/README.md)。
