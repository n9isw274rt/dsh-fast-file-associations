# 排查

## 装了但没感觉变快

1. **确认插件是启用状态**：DSH 0.3 升级后，插件可能被保留为停用；到插件管理里重新启用并重启 DSH。启用后调试宿主进程应能看到一个 `powershell.exe ... -File <插件目录>\helper.ps1`。
2. **打开状态面板**：**设置 → 打开方式加速**。正常应显示「已激活」，工作模式含 `desktopFiles（DSH 0.3）`，助手进程为「就绪」并带 PID。
3. **看计数变化**：点一次文件的「打开方式」后，面板里的「查询总数」「内存命中 / 查询助手」应增加，最近查询耗时应在毫秒级。面板每 2 秒刷新，离开页面即停止。
4. **启动头几秒**：宿主启动约 1.2 秒后开始一次性编译助手（约 3–4 秒）。在这期间的请求会走官方实现（约 4 秒），之后才快。

## 面板里助手状态不对

- **尚未启动 / 启动中**：等几秒；首次需要 `Add-Type` 编译。仍不动就重启 DSH。
- **重启冷却中**：助手崩溃或超时后 30 秒内不再拉起，期间全部走官方实现（功能不受影响）。最近错误会显示在面板底部。
- **已停止 / 启动失败**：通常是 `powershell.exe` 被策略禁用/被杀软拦截。可在插件目录手动验证：

```powershell
powershell.exe -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File .\helper.ps1
```

正常会立刻打印 `{"ready":true}` 并等待 stdin。按 Ctrl+C 结束。

## 查助手进程

```powershell
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like '*helper.ps1*' } |
  Select-Object ProcessId, CreationDate, CommandLine
```

多个 DSH 宿主实例各有一个助手，正常；DSH 正常退出后助手应随之结束。

## 面板无法读取状态

面板走 `GET /fast-file-associations/status`，需要 owner 认证。若显示读取失败，可检查：

- 是否从 DSH 的桌面窗口/已认证浏览器打开；
- 插件是否已启用（状态路由属于宿主插件）；
- 重启 DSH 后重试。

## 想彻底清除

1. 插件管理里移除「打开方式加速」，重启 DSH；
2. 删除插件目录（旧版留下的 `metrics.jsonl` 也可以直接删，现在插件不再写它）；
3. 确认没有残留的 `helper.ps1` 进程。

## 复现官方慢路径做对比

见 [../demo/README.md](../demo/README.md) 与 [../demo/PROMPT.md](../demo/PROMPT.md)：在新会话中粘贴提示词，助手会创建并展示 24 个交付文件；展开「全部 24 个文件」，再反复点击「收起」和展开约 10 次，即可观察到 `associations.ps1` PowerShell 进程累积到 200 个以上。测试官方实现前请先停用本插件。

## 某些扩展名始终未缓存 / 回退类型

若状态页的「回退类型」列出少数扩展名（例如 `.html`、`.zip`、`.7z`），说明 `SHAssocEnumHandlers` 在该类型中枚举到了损坏的处理器条目（读取名称时返回 `HRESULT E_FAIL`）。插件的助手会跳过单个无法读取的处理器条目并保留其它可用程序，不会再让单个坏条目导致整类失败。

## 提交问题时请附上

- Windows 版本、DSH 版本；
- 设置页面板截图或有问题的状态字段；
- 助手进程是否在跑（上面的命令输出）。
