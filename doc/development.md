# 开发与自测

## 目录

```
index.js            宿主插件：包装 desktopFiles / sessionController、管理助手、缓存、回退、状态路由
client.js           客户端插件：settings.section 状态页（slot + locale，无 DSH primitives 依赖）
helper.ps1          常驻助手：Add-Type 一次 + C# 关联读取器（L/R/O/S/C 命令）
cordis.patch.yml    bundle 补丁，插入一行插件
package.json        bundle 清单（dsh.bundle.patch + dsh.client + 导出 client/locale/icon）
locale/{en,zh}.json 插件页标题、描述、详情文档路径
icon.svg            插件图标
doc/                文档
dev/                自测脚本（不随 bundle 加载）
demo/               直接粘贴的新会话压测提示词（不随 bundle 加载）
```

## 参数

都在 `index.js` 顶部，改完需要重启宿主（或由插件管理器重新加载）：

| 常量 | 默认 | 作用 |
|---|---|---|
| `CACHE_TTL_MS` | 10 分钟 | 同一扩展名答案的有效期，过期后用 `R` 重建 |
| `REQUEST_TIMEOUT_MS` | 5000 | 单次助手请求超时，超时视为助手卡死并重启 |
| `START_TIMEOUT_MS` | 20000 | 助手从启动到 `{"ready":true}` 的上限 |
| `MAX_CACHED_CLASSES` | 256 | 宿主内存里最多缓存多少个扩展名 |
| `RESTART_COOLDOWN_MS` | 30000 | 助手崩溃后的重启冷却，避免每点一次就 fork 一次 |
| 预热延时 | 1200 | `apply` 后多久在后台拉起助手 |
| 面板刷新间隔 | 2000 | 设置页挂载时拉状态的周期；页面隐藏/卸载后停止 |

## DSH 0.3 适配点

- 宿主侧不再要求 `sessionController`；通过 `ctx.inject(['desktopFiles'], ...)` 可选注入，包装 `applications(request, signal)` 和 `open(request, signal)`。
- `open` 成功返回 `{ opened: true }`（0.3 的 `DesktopFileOpenValue`）；默认打开和 `reveal` 仍委派官方实现。
- 仍保留 `ctx.inject(['sessionController'], ...)` 分支，旧版 0.2.x 也能包装。
- 状态路由：`GET /fast-file-associations/status`，`auth: 'required'`，并检查 `peer.principal.kind === 'owner'`。
- 客户端 `client.js` 通过 `window.__ModuleLoader__.load({ id: 'dsh-fast-file-associations', factory(require) { ... } })` 加载；`package.json` 的 `dsh.client` 声明 `./client`。
- 页面用 `ctx.slots.inject('settings.section', ...)` 注册 id `fast-file-associations`，`label: () => t('nav')`；`locale` 选项让框架注入 `t` 席位。
- 仅使用 `react` 与主题 token（`--dsw-alias-*`、`--dsw-radius-*`）；不 import 其它 DSH Client 包。

## 本地自测

需要 Node ≥ 20（DSH 自带的运行时即可）。全部脚本都从仓库内相对定位，不依赖绝对路径。

```powershell
# 语法检查
node --check index.js
node --check client.js

# 直接测助手协议：冷启动、L/R/S、未知命令、字段合法性
node dev/test-helper.mjs

# 用桩 desktopFiles + webServer 加载真实插件模块，走包装后的方法并读状态路由
node dev/harness.mjs

# 显式「用某应用打开」的快路径（会用记事本开一个临时 txt，测完自动关闭/删除）
node dev/harness-open.mjs

# 助手不可用时的回退（临时把 helper.ps1 改名，测完改回）
node dev/harness-fallback.mjs
```

`dev/harness.mjs` 会打印类似：

```
first .xlsx (helper cold)           203 ms   apps=24  default=WPS Office
same class, other file              0.04 ms   apps=24  default=WPS Office
status route status: 200 | active: true | modes: desktopFiles
status helper: ready | counters: {"queries":5,"hits":3,"misses":2,...}
```

## 设置页状态字段

状态对象由 `statusSnapshot()` 生成（只在面板请求时执行）：

- `plugin`: name / version / platform / pid / startedAt / uptimeMs
- `active`, `modes`（`desktopFiles`、`sessionController`）
- `helper`: state（ready/starting/cooldown/stopped/idle）、pid、uptimeMs、pending、extensions、icons、names、lastError
- `cache`: hostClasses、maxClasses、ttlMs、inflight
- `counters`: queries、hits、misses、fallbacks、errors、opens、openFallbacks
- `fallbackClasses`: 按扩展名记录的回退次数与最近原因（设置页显示「回退类型」）
- `latency`: lastMs、avgMs、samples、lastClass、lastAt、openLastMs、openAvgMs
- `lastError`

计数在内存中，不写磁盘；路由需要 owner 认证。页面打开后才轮询（2 秒），隐藏或关闭后停止。

## 装到本地 DSH 里试

改完代码后：插件管理里移除旧的，再「添加插件 → 本地目录」选本仓库目录；然后重启 DSH。升级到 0.3 后若旧条目被停用，需要在插件管理里重新启用一次。

> 改 `index.js` 必须重启宿主才会加载新代码（模块只导入一次）。改 `helper.ps1` 则需要重启宿主或让助手重启一次。改 `client.js` 后刷新页面/重新加载客户端模块。

## 压测演示

`demo/PROMPT.md` 提供可直接粘贴到新会话的提示词，不依赖命令行脚本。提示词让助手在工作目录创建 24 个不同扩展名的空文件，并通过 `present` 工具登记为交付文件。DSH 的交付文件区域默认只显示前 4 个卡片，其余卡片在点击「全部 24 个文件」后同时挂载；每张卡片的 `deliverables.file.actions` 控件会调用 `desktopFiles.applications`，官方 Windows 实现因而并发启动多个 `associations.ps1` PowerShell 进程。详见 [../demo/README.md](../demo/README.md) 与 [../demo/PROMPT.md](../demo/PROMPT.md)。

## 发版检查表

- [ ] `node --check index.js && node --check client.js`
- [ ] `node dev/test-helper.mjs` 通过（协议与字段形状）
- [ ] `node dev/harness.mjs` 命中缓存 < 1 ms，内置路径调用次数为 0，状态路由返回 200
- [ ] `node dev/harness-fallback.mjs` 正确委派
- [ ] `node dev/harness-open.mjs` 的显式打开走快路径，未知应用/默认打开委派
- [ ] `package.json` 版本号 + `files` 覆盖所有运行期文件（含 `client.js`）
- [ ] `locale/*.json` 的 `meta.detail` 指向 `doc/DETAIL.md`
- [ ] `cordis_inspect` 的 `settings.section` 占有者包含 `fast-file-associations` 且 active
- [ ] 在真实 DSH 里装一次，打开 **设置 → 打开方式加速** 看到实时状态
