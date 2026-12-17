# 打开方式加速

一个 DeepSeek Harness（DSH）插件。**让 Windows 上的「打开方式」菜单不再每次卡 4 秒。**

装完之后你什么都不用做：原来那个「打开」按钮和菜单照旧，只是变快了。

支持 DSH 0.3（当前 0.3.0-rc.3 已验证）并兼容 0.2.2 及以上；在 DSH 0.3 的设置里还能看到实时的运行状态面板。

| 操作 | 装之前 | 装之后 |
|---|---|---|
| 点开「打开方式」菜单 | 等 3.7–4.2 秒，图标一个个蹦出来 | 几乎立刻 |
| 同一个文件类型再看一次 | 又是 4 秒 | 立即（0.02 毫秒） |
| 换一个没用过的文件类型 | 又是 4 秒 | 0.05–0.25 秒 |
| 选「用某个应用打开」 | 约 4 秒才启动 | 约 0.2 秒 |

---

## 为什么会慢

DSH 每次要显示这个菜单，都会**现场启动一个 PowerShell 进程，再现场编译一段 C# 程序**去问 Windows「这个文件能用什么打开」。真正干活的部分只有 0.17 秒，剩下的 4 秒全花在启动和编译上。

本插件让那段程序**只编译一次**，然后常驻在后台回答问题。第一次问某个文件类型时查一次并缓存，之后再问就是直接读内存。

---

## 安装（约 3 分钟）

1. **确认 DSH 版本**：0.2.2 或更高。太老的话先在 DSH 里升级。
2. **拿到本仓库**，二选一：
   - 点页面右上角绿色的 **Code** → **Download ZIP**，解压到任意位置（路径建议不含中文和空格，例如 `D:\dsh-fast-file-associations`）；
   - 或者 `git clone` 到本地。
   注意要保留整个文件夹，别只把里面的某个文件拿出来。
3. **在 DSH 里添加插件**：打开 DSH → **插件（Plugins）** → **添加插件（Add plugin）** → 选择本地目录 → 选中上一步那个文件夹（里面有 `package.json` 的那一层）。
4. **重启 DSH**，让它加载新插件。
5. **确认装上了**：插件列表里会出现 **「打开方式加速」**，并且是启用状态。

> 升级到 DSH 0.3 后如果它显示为停用，重新启用一次并重启 DSH 即可。

> 不需要安装 Python、Node、Visual Studio 或任何编译工具。插件用的是 Windows 自带的 PowerShell 5.1。

---

## 怎么确认它真的生效了

- 随便点一个文件的「打开方式」：第一次可能有一瞬间的加载（0.05–0.25 秒），第二次开始是瞬时。
- 想看状态：打开 **设置 → 打开方式加速**，可以看到运行模式、助手进程、缓存数量和查询耗时；统计只在内存里，不写磁盘，离开页面后停止刷新。

### 想在朋友面前复现「官方有多慢」？

`demo/` 里有一套可重复的压测演示，可以把官方实现同时拉起的 `associations.ps1` 进程数打到 24 甚至更高。给新会话的提示词见 [demo/PROMPT.md](demo/PROMPT.md)，命令见 [demo/README.md](demo/README.md)。

---

## 卸载

插件管理里找到「打开方式加速」→ 移除 → 重启 DSH。会立刻恢复成原来的行为。

---

## 系统要求

- Windows 10 / 11
- DeepSeek Harness 0.2.2 及以上（0.3 推荐，适配了新的 `desktopFiles` 服务）
- 不需要额外运行时

非 Windows 系统上插件会自己失效（所有查询原样交回 DSH），不会报错也不会影响使用。

---

## 常见问题

**会不会改我的默认打开方式？**
不会。它只读取「这个类型能用哪些程序打开」这个列表，以及在你明确选择某个程序时用它打开一次，和手动右键选择完全一样。

**安全吗？**
只调用 Windows 自带的 Shell 关联查询（`SHAssocEnumHandlers` 等），不联网、不写注册表、不改文件关联。源码全部在这个仓库里，`helper.ps1` 就是那段常驻的 C#。

**为什么多了一个 60 MB 的后台进程？**
那是常驻助手，里面装着编译好的关联查询程序。DSH 退出时它会自动结束，不会残留。

**我新装了一个软件，为什么「打开方式」里没有？**
缓存有效期 10 分钟。等十分钟或重启 DSH 就会出现。

**第一次点某个文件类型为什么不是 0 秒？**
需要先向 Windows 枚举一次并取回每个程序的图标（约 0.05–0.25 秒），之后就是这个类型的缓存了。

**会不会有兼容性问题？**
不会。任何时候只要助手没准备好、崩了或超时，这一次请求就原样交回 DSH 原来的实现，只是慢一点。

---

## 想了解实现细节

- [doc/DETAIL.md](doc/DETAIL.md) — 插件详情（会显示在 DSH 的插件页）
- [doc/how-it-works.md](doc/how-it-works.md) — 调用链、缓存策略、实测数据与设计取舍
- [doc/troubleshooting.md](doc/troubleshooting.md) — 装了没效果怎么排查
- [doc/development.md](doc/development.md) — 改代码、跑自测脚本
- [demo/README.md](demo/README.md) — 压测演示与 `associations.ps1` 进程监控

---

## English

A DeepSeek Harness plugin for Windows. DSH spawns PowerShell and compiles C# on every "Open with" query (~4 s). This plugin keeps that reader compiled in a warm helper process, caches one answer per extension and one icon per application, and answers the existing Host method from memory: 0.02–0.04 ms for a cached type, 0.05–0.25 s the first time a type is seen. DSH 0.3's `desktopFiles` service is supported (and the older `sessionController` methods are still wrapped). Every failure falls back to the built-in implementation.

Install: download or clone this repository, then in DSH open **Plugins → Plugin manager → Add plugin → Local directory** and pick this folder. Restart DSH. Windows 10/11 and DSH 0.2.2+ required; no extra runtime. After enabling, **Settings → Fast file associations** shows live helper/cache/query status.

The `demo/` folder adds a reproducible stress demo and new-session prompt that calls the official reader concurrently and reports the peak number of `associations.ps1` processes.

## License

MIT
