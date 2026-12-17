# dsh-fast-file-associations

适用于 DeepSeek Harness（以下简称 DSH）的 Windows 文件关联查询加速插件。安装并启用后，用户无需改变原有操作习惯：文件「打开方式」的应用程序列表改由常驻助手进程从内存直接返回，从而显著缩短菜单等待时间。

- 当前版本：1.1.1
- 支持系统：Windows 10 / 11
- 兼容 DSH：0.2.2 及以上（当前 0.3.0-rc.3 已验证）

## 效果

| 操作 | DSH 原生实现 | 安装本插件后 |
|---|---|---|
| 打开某一文件类型的「打开方式」菜单 | 约 3.7–4.2 秒 | 首次约 0.05–0.25 秒，此后几乎无需等待 |
| 再次查看同一文件类型 | 约 3.7–4.2 秒 | 约 0.02–0.04 毫秒（命中内存缓存） |
| 使用指定应用程序打开文件 | 约 4 秒 | 约 0.2 秒 |
| DSH 启动时的一次性准备 | 无 | 后台约 3–4 秒，不阻塞界面 |

## 问题说明

DSH 原生实现在每次需要显示「打开方式」列表时，都会执行以下操作：创建临时脚本 `associations.ps1`，启动 `powershell.exe`，通过 `Add-Type` 现场调用 `csc.exe` 编译 C# 程序，随后枚举 Shell 处理器并提取图标。真正用于查询的耗时约为 0.17 秒，其余时间主要消耗在进程启动与代码编译上。

本插件采用以下方式消除重复开销：

1. 在 DSH 启动约 1.2 秒后，自动启动一个常驻助手进程；`Add-Type` 编译只执行一次。
2. 查询结果按扩展名缓存（默认有效期 10 分钟），同一扩展名的所有文件共用结果。
3. 图标按应用程序缓存，同一个应用不会重复提取。
4. 同一扩展名的并发查询合并为一次。
5. 仅接管「用指定应用打开」；默认打开与「显示文件位置」仍由 DSH 原生实现处理。
6. 助手未就绪、异常、超时或返回异常数据时，自动回退到 DSH 原生实现，不影响可用性。

## 安装

1. 确认 DSH 版本为 0.2.2 或更高。建议使用 0.3 及以上版本。
2. 获取本仓库，可任选一种方式：
   - 在 GitHub 页面选择 **Code** → **Download ZIP**，解压至本地目录（建议路径中不含中文和空格）；
   - 或使用 `git clone` 克隆到本地。
   请保留完整文件夹，勿只复制其中单个文件。
3. 打开 DSH → **插件（Plugins）** → **添加插件（Add plugin）** → **本地目录** → 选择上一步所得文件夹（即包含 `package.json` 的目录）。
4. 重启 DSH。
5. 在插件列表中确认「打开方式加速」处于启用状态。

> 若从旧版升级到 DSH 0.3 后发现插件显示为停用，请重新启用该插件并重启 DSH。

不需要安装 Python、Node、Visual Studio 或其他编译工具；插件使用 Windows 自带的 PowerShell 5.1。

## 验证是否生效

1. 打开 **设置（Settings）** → **打开方式加速**，应能看到状态面板。
2. 面板将显示以下信息：运行状态、工作模式（`desktopFiles（DSH 0.3）` 或兼容模式）、插件版本、助手进程状态与 PID、运行时长、缓存数量、查询次数、缓存命中次数、回退次数及最近查询耗时。
3. 触发一次文件的「打开方式」查询后，相关计数应随之增长，最近查询耗时处于毫秒级。
4. 状态数据仅保存在内存中，不写入磁盘；面板仅在打开期间每 2 秒刷新一次，离开页面后停止轮询。

状态面板的只读接口为 `GET /fast-file-associations/status`，仅对已认证的 owner 开放。

## 复现官方性能问题

[demo/PROMPT.md](demo/PROMPT.md) 提供了一段可直接粘贴到新的 DSH 会话的提示词，无需安装脚本或执行命令行。提示词要求助手在当前工作目录的 `open-with-demo` 文件夹中创建 24 个不同扩展名的空文件，调用 `present` 工具将它们全部登记为交付文件，并在回复中以行内代码逐个引用这些文件名。

验证步骤如下：

1. 打开任务管理器的「详细信息」页，准备观察 `powershell.exe` 进程数量。
2. 新建 DSH 会话（标准模式），将 [demo/PROMPT.md](demo/PROMPT.md) 中的提示词完整粘贴并发送。
3. 助手回复完成后，点击交付文件区域下方的 **「全部 24 个文件」** 按钮展开，随后点击 **「收起」**，再点击 **「全部 24 个文件」**，如此反复约 10 次（每次间隔约半秒）。
4. 首次展开时，折叠的后 20 张文件卡片会同时挂载并各自触发一次 `desktopFiles.applications` 查询；收起会卸载这 20 张卡片，再次展开会重新挂载并发起约 20 个新查询。因此在进程尚未退出时反复切换，可观察到 **200 个以上** `powershell.exe` 进程执行 `associations.ps1`。达到演示效果或界面明显卡顿后停止点击，等待约 30 秒即可恢复；若只展开一次，峰值通常约为 20–24 个。
5. 回复中的文件名均为可点击的文件引用；逐个点击打开侧边栏预览，可观察来回查看文件时的重复查询。

本演示用于观察 DSH 官方实现的行为。若已启用「打开方式加速」插件，请先在插件管理中停用它并重启 DSH。完整说明见 [demo/README.md](demo/README.md)。

## 卸载

在插件管理中找到「打开方式加速」→ 移除 → 重启 DSH，即可恢复 DSH 原生行为。插件目录中的历史 `metrics.jsonl` 文件可一并删除，不影响使用。

## 系统要求

- Windows 10 / 11
- DeepSeek Harness 0.2.2 及以上（0.3 推荐）
- 无需额外运行时；使用系统自带的 Windows PowerShell 5.1

非 Windows 系统上插件不会启用加速，所有调用自动回退到 DSH 原生实现。

## 常见问题

**是否会修改系统默认打开方式？**
不会。插件仅读取「某类型文件可用哪些程序打开」的列表；在用户明确选择某个程序时，使用该程序打开一次，与手动右键选择效果一致，不修改默认关联。

**是否安全？**
插件仅调用 Windows Shell 原生接口（`SHAssocEnumHandlers` 等）读取关联信息，不联网、不写注册表、不修改文件关联。完整源码在仓库中公开，其中 `helper.ps1` 即常驻的 C# 实现。

**为什么后台多了一个约 60 MB 的进程？**
该进程为常驻助手，内部加载了已编译的关联查询程序。DSH 退出时其标准输入关闭，助手会自动结束。

**新安装的软件为何没有出现在「打开方式」中？**
缓存有效期为 10 分钟，等待过期或重启 DSH 后即可看到。

**首次查询某个文件类型为何需要数百毫秒？**
需要先向 Windows 枚举该类型的处理器并提取图标，耗时约 0.05–0.25 秒；此后该类型将使用缓存结果。

**会不会影响兼容性？**
助手未就绪、崩溃或超时时，当前请求会原样交回 DSH 原生实现，仅耗时增加，功能不受影响。

## 文档

- [doc/DETAIL.md](doc/DETAIL.md)：插件详情页（显示在 DSH 的插件页面）
- [doc/how-it-works.md](doc/how-it-works.md)：调用链、缓存策略、实测数据与设计取舍
- [doc/troubleshooting.md](doc/troubleshooting.md)：安装后未生效的排查方法
- [doc/development.md](doc/development.md)：源码说明、自测脚本与发版检查表
- [demo/README.md](demo/README.md)：压测演示与 `associations.ps1` 进程监控
- [demo/PROMPT.md](demo/PROMPT.md)：用于新 DSH 会话的演示提示词

## English

dsh-fast-file-associations is a Windows plugin for DeepSeek Harness (DSH). DSH natively spawns PowerShell and compiles a C# association reader on every "Open with" query, which takes roughly 4 seconds per request. This plugin keeps that reader compiled in a warm helper process, caches one result per file extension and one icon per application, and answers the existing Host methods from memory. Cached queries take approximately 0.02–0.04 ms; the first query for a new file type takes roughly 0.05–0.25 s. Every failure falls back to the built-in implementation.

Supported versions: Windows 10/11 and DSH 0.2.2 or later (DSH 0.3.0-rc.3 verified). Installation: download or clone this repository, then open **Plugins → Add plugin → Local directory** in DSH, select this folder, and restart DSH. After activation, **Settings → Fast file associations** displays live helper, cache and query status.

The `demo/PROMPT.md` file contains a prompt to paste directly into a new DSH session. The assistant creates 24 empty files with different extensions, registers them as deliverables through `present`, and references them inline. After the turn ends, clicking **All 24 files** expands the remaining cards; each card's native opening control invokes `desktopFiles.applications`, producing a burst of `associations.ps1` PowerShell processes on the official Windows implementation. Repeatedly clicking **Collapse** and **All 24 files** remounts the 20 hidden cards each time and can accumulate over 200 PowerShell processes. Disable the plugin before running this comparison.

## 许可

MIT License
