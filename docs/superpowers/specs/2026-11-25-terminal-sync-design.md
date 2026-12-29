# dsh-terminal-sync 设计

## 目标

启用插件后，DSH Web 侧栏终端自动采用本机终端配置的字体、默认前景、默认背景和 ANSI 16 色。首个配置来源为 Windows Terminal，验收环境为 WSL 中运行的 DSH 3080。浏览器使用自己的字体库解析同步来的字体名。

## 查找和读取配置

宿主模块 `dsh-terminal-sync/windows-terminal` 提供 `createWindowsTerminalSettingsReader()`。调用返回的读取器取得一次文件快照，`settings` 供宿主解析动作，`appearance(profile)` 在同一份快照中按名称或 GUID 读取外观。原始设置不发给浏览器。侧栏的单 profile 读取器复用此入口。

- WSL 宿主调用 Windows 进程读取 `%LOCALAPPDATA%`，用 `wslpath` 转为挂载盘路径，再按 Windows Terminal 的标准位置查找 `settings.json`。3080 的 systemd 服务环境已验证能完成这一步。
- 优先采用用户显式指定的 profile。自动模式按 `defaultProfile` 的 GUID 或名称找到默认 profile，若它是 WSL profile 就采用它，否则查找唯一可识别的 WSL profile。候选有多个时提示选择。确定来源后解析 `profiles.defaults`、profile 和引用的配色方案。
- 启动时读取配置，在文件保存后重新解析。读取失败时保留上次有效配置，首次读取失败时使用 DSH 自带设置。
- 配置读取和 DSH 配色应用分开。以后可根据实际使用的 Linux 终端增加读取方式，例如 kitty、Alacritty 的配置文件或 GNOME Terminal 的 GSettings。首次实机验收使用 Windows Terminal。

## 在 DSH 中应用

复用 DSH 的主题覆盖能力。为原生侧栏终端增加作用域内的外观入口，将字体交给现有的 xterm 字体更新和网格测量流程，将前景、背景和 ANSI 16 色设为 xterm 的默认配色。终端留白使用同一背景色。Windows Terminal 的 `purple` 和 `brightPurple` 分别映射到 xterm 的 `magenta` 和 `brightMagenta`。

插件更新外观时，已打开的终端直接应用新值，新建和重连的终端从同一配置初始化。应用发出的 OSC 临时改色沿用 DSH 现有处理，颜色重置回到当前同步的默认值。停用插件时移除覆盖，恢复 DSH 中保存的字体和默认配色。

独立安装和 DSH Workspace 组合包都只插入 `dsh-terminal-sync` 一行，不停用宿主的 `ui-sidebar-terminal`。组合包里的插件行不会单独检查子包的平台声明，Host 加载时复用 DSH 的 `assertBundlePlatform` 校验 Windows 或 WSL。

收到有效配置时，在 `sidebar.right.pane.tab` 以优先级 -1 注册同键的终端正文，复用原生条目的视图注入、翻译和控制器。DSH 继续负责标签、快捷键和终端进程。撤销注册后原生正文自动接管，原生终端模块重载时同步释放旧注入。

构建使用锁定的 DSH `0.4.0-rc.1` npm 包，在构建目录内应用外观补丁。只打包终端正文及其依赖，保留上游的输入法提交处理和全选事件。`terminal-theme.ts` 部分可单独应用，供全局终端复用。

## 验收

同一安装包分别在 DSH `0.3.0-rc.2` 和 `0.4.0-rc.1` 使用独立 DSH_HOME、Web profile 和端口验收。Web 测试默认使用隔离的 Windows Terminal 配置，验证 shell 输入、全选和明暗切换。可用 `DSH_TEST_SETTINGS` 指定其他样例。

### 初版实机验收

- 在 3080 的宿主环境自动识别 `ArchWSL`，读取 `DejaVu Sans Mono for Powerline` 和 `Tango Dark (modified)`。
- Windows 浏览器实际用同步的字体渲染 Powerline 分隔符。终端字符区和留白使用 `#353945`，默认文字色为 `#D3D7CF`。
- 将 DSH 终端的 16 个调色板值与 Windows Terminal 配置逐项比较。渲染测试使用 ANSI 索引前景和背景色，区分实际调色板值与 xterm 的文字对比度校正。
- 修改源配置后验证已打开终端的更新，再验证新建、重连、OSC 重置和停用插件时的行为。
