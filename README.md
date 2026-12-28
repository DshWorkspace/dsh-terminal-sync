# <img src="assets/terminal-sync-icon.svg" width="30" height="30" alt=""> dsh-terminal-sync

把 Windows Terminal 的字体、前景、背景和 16 色 ANSI 调色板自动同步到 DeepSeek Harness 的 Web 侧栏终端。默认读取 Windows Terminal 的 WSL profile，保存源配置后会自动更新。

面向 Windows Terminal 与 WSL，支持 DSH **0.3.x** 和 **0.4.x**。同一安装包已在 **0.3.0-rc.2** 和 **0.4.0-rc.1** 上验证。浏览器使用本机已安装的字体。

[安装指南](manual/安装指南.md)

内置配色数据取自 [Windows Terminal 默认配置](https://github.com/microsoft/terminal/blob/e35962eb3e5328cbb2b69566e706e4bb75bf16b9/src/cascadia/TerminalSettingsModel/defaults.json)。[许可证](LICENSE-WINDOWS-TERMINAL)
