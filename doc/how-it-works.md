# 原理、数据与取舍

## 1. 上游为什么慢

DSH 的「打开方式」在 Windows 上走这条链（0.3 的 `desktopFiles` 服务；0.2 把同样两个方法挂在 `sessionController` 上）：

```
浏览器  sidebar.right.tab.document.actions → FileOpenTarget → useFileApplications
          └─ remote.desktopFiles.applications
宿主    DesktopFiles.applications（0.3）/ SessionController.workspacePathApplications（0.2）
          └─ nativeFileApplications → queryFileApplications → windowsFileApplications
              └─ mkdtemp + 写 associations.ps1 + execFile("powershell.exe", [-STA, -File …])
Windows SHAssocEnumHandlers → 逐个 SHDefExtractIcon → PNG → base64 → JSON
```

`windowsFileApplications` 每次都会做完整四件事：建临时目录、写 8 KB 脚本、起 PowerShell、在脚本里 `Add-Type`（现场拉起 `csc.exe` 编译 C#），然后进程退出。脚本内容与文件路径无关，C# 源码每次都是同一份。

在本机（Windows 10 19045 / PowerShell 5.1 / 有杀软实时扫描）拆开看：

| 阶段 | 耗时 |
|---|---|
| PowerShell 冷启动（`-Command exit 0`） | 2.33–2.52 s |
| `Add-Type` 现场编译 C#（另起 `csc.exe`） | 0.67–0.76 s |
| `SHAssocEnumHandlers` + 23 个图标 + JSON | 0.17–0.19 s |
| 单次完整调用 | 3.72–4.16 s（冷态 5.8 s） |
| 6 个不同扩展名并发 | 18.6 s 墙钟 / 41.3 s CPU / 同时 4 个 `csc.exe` |
| 单次返回体 | 56.6 KB，其中图标 52.7 KB（93%） |

也就是说 **96% 的成本与「哪个文件、哪种类型」无关**，纯属每个请求重付一遍。

## 2. 接管点

插件只在宿主侧包方法，不动 UI、不动 RPC 协议、不动 `cordis.patch.yml` 里其它行。0.3 包的是 `desktopFiles.applications` / `desktopFiles.open`；旧版则包 `sessionController` 上的同名能力：

```js
const original = controller.applications
Object.defineProperty(controller, 'applications', { configurable: true, writable: true, value: wrapped })
```

为什么能这么包：`applications` 是服务原型上的方法，在实例上 `defineProperty` 一个同名自有属性即可遮蔽；`restore()` 用 `Reflect.deleteProperty` 删掉自有属性，原型方法原样回归，不留痕迹。插件通过 `ctx.inject(['desktopFiles'], ...)` 等可选注入挂载，所以没有该服务的旧版本会自动落到 `sessionController` 分支。这也让插件在 HMR 重载时能先撤销上一代包装再重装。

`open` 同理，但**只在请求里带了 `application`（用户明确选择某个程序）时才接管**，且成功时返回 0.3 契约的 `{ opened: true }`。默认打开（双击语义）不接管：Windows 自己通过 Explorer 解析，接管反而有启动两次的风险。

## 3. 常驻助手

`helper.ps1` 在宿主启动 1.2 秒后（空闲时）由插件拉起，`Add-Type` 只执行一次，然后进入「一行请求 / 一行回答」的循环：

| 命令 | 含义 |
|---|---|
| `L .xlsx` | 列出一个扩展名的全部处理器（含图标） |
| `R .xlsx` | 作废该扩展名缓存后重建（TTL 到期时用） |
| `O <b64 path> <b64 app>` | 用指定处理器打开文件（`IHandler.Invoke` + Shell 生命周期守护） |
| `S` / `C` | 统计 / 清空 |

C# 侧有两级缓存：`ByExtension`（答案）与 `IconById` / `NameById`（按应用 id）。图标只跟应用有关，所以 `.docx` 复用了 `.xlsx` 已经提取过的 Office 图标——这就是为什么第二个类型的首次查询只要 50 ms 左右，而不是再花 200 ms。

编排层（`index.js`）再加两层：宿主内存 Map（按扩展名，10 分钟 TTL）与 `inflight` 合并（同一类型并发只发一次请求）。客户端自己的 `answers` 快照也存在，因此**同类型第二次点击连 RPC 都不会发**。计数与延迟也只保存在内存里，不写任何日志文件；只有设置页打开时才会通过 `GET /fast-file-associations/status` 读取快照。

## 4. 实测（本机）

| 场景 | 官方实现 | 插件 |
|---|---|---|
| 某类型首次（23 个应用，含图标） | 3.7–4.2 s | 167–240 ms |
| 同类型再次（宿主 Map 命中） | 3.7–4.2 s | 0.02–0.04 ms |
| 助手进程内单次查询 | — | 0.6–1.0 ms |
| 用指定应用打开 | 约 4 s | 约 205 ms |
| 无扩展名的文件 | 约 4 s | 0.01 ms（直接返回空） |
| 宿主启动一次性成本 | 0 | 后台 3–4 s，不阻塞界面 |

## 5. 回退契约（永远不会更差）

以下任一情况，这一次调用原样交给 `original.call(controller, …)`，行为、错误码、语义全部由 DSH 自己决定：

- 助手还没就绪（宿主刚启动的头几秒）、已崩溃、在 30 秒重启冷却期内；
- 请求超时（5 秒）、stdin 不可写、助手返回非法 JSON 或字段不合规；
- 请求被 `signal` 取消；
- 路径没有扩展名（直接返回 `[]`，这是唯一不委派的短路，语义与「没有任何关联程序」一致）；
- 显式打开时，用户选的 id 不在本次报告的列表里（先重新校验，再委派）。

`dispose()` 会撤销两个方法包装并结束助手进程；助手在 stdin 收到 EOF（宿主异常退出）时也会自己结束，不留孤儿。

## 6. 安全边界

- 只读：调用 `SHAssocEnumHandlers` / `AssocQueryString` / `SHDefExtractIcon`，不写注册表、不改默认关联。
- 不联网，不访问文件内容（只用路径的扩展名，以及打开时由 Shell 提供的 `IDataObject`）。
- 启动动作只接受**本次会话里刚从 Shell 读到的 id**，不信任任意传入值（由 `apps.some(...)` 校验后才执行）。
- 用户明确选择的应用通过 `IHandler.Invoke` 启动，与 DSH 原生路径完全同一条 Shell 通道（打包应用、DDE、命令模板都一致）。

## 7. 已知限制与未验证项

- 仅 Windows。其他平台助手无法启动，全部走回退。
- 新装/卸载某个关联程序后，最多 10 分钟（TTL）或重启宿主才反映。
- 助手常驻约 60 MB 工作集。
- **未实测**：真实点击时 WebSocket/RPC 那一跳的耗时。Web GUI 有 token 认证，自动化驱动该 Electron 窗口受限；宿主方法侧的数字是实测的，端到端按「1 ms 数据 + 数 ms 传输」估算为个位数毫秒量级。
- 返回体仍是 56 KB / 93% 图标。若继续优化，方向是元数据先行、图标按 app id 懒取（客户端已有按 id 复用的 Map）。

## 8. 设置页与状态路由

客户端插件只注册一个 `settings.section`（id `fast-file-associations`，顺序 200，标签「打开方式加速」）。组件挂载后每 2 秒请求一次只读的 `GET /fast-file-associations/status`（`auth: 'required'`，并检查 `peer.principal.kind === 'owner'`），页面隐藏或卸载时停止轮询。路由处理器同步读取内存计数，活跃助手存在时追加一次 `S` 命令取得缓存数量，无磁盘写入。

客户端只依赖 `react` 与框架的 `slots`/`locale` 服务，不 import 其它 DSH 客户端包；样式只用 `--dsw-alias-*` / `--dsw-radius-*` 主题变量。

## 9. 提示词压测的触发路径

DSH 的交付文件区域（`dsh-client-ui-deliverables`）会把一个回合内通过 `present` 登记的文件显示为卡片；超过 4 个时只先显示前 4 个，其余折叠在「全部 N 个文件」按钮后。点击展开后，剩余卡片同时挂载。每张卡片承载 `deliverables.file.actions` 的 `FileRouteAction`；其 `useFileApplications(actionUrl, queryRoute, available)` 在首个子订阅时发起 GET 查询，宿主随后调用 `desktopFiles.applications`。官方 Windows 实现每次查询都会创建并执行一个 `associations.ps1`，因此展开 24 个文件卡片会在短时间内产生约 20 个新的 PowerShell 进程（前 4 个在回合结束卡片首次出现时已先触发）。`demo/PROMPT.md` 即利用这一界面行为，无需脚本即可在新会话中复现。

点击「收起」时，折叠的 20 张卡片被卸载；再次展开时它们重新挂载并创建全新的订阅状态，于是每轮展开都会再发起约 20 个查询，而不是复用上一轮的查询结果。按 24 个文件、反复切换约 10 轮估算，总查询数约为 `4 + 20 × 10 = 204`；由于每个官方查询要启动 PowerShell 并编译 C#（约 4 秒），在进程尚未退出时反复切换会叠加到 200 个以上，这就是提示词要求反复展开/收起的原因。

## 10. 处理异常的单个处理器

Windows 的 `SHAssocEnumHandlers` 对某些扩展（本机实测 `.html`、`.zip`、`.7z`）会枚举到名称读取失败的处理器条目；继续读取该条目会抛出 `HRESULT E_FAIL`，导致整类查询失败。助手现在对每个处理器单独捕获 `GetName` 异常并跳过该条目，保留同一扩展名下的其它可用程序，不再让单个损坏的注册项拖垮整个类型；`Open` 遍历时也做同样保护。
