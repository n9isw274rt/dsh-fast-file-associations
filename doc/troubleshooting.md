# 排查

## 装了但没感觉变快

1. **确认插件是启用状态**：插件管理里找到「打开方式加速」，应显示已启用。刚装完需要重启 DSH 才会加载。
2. **确认查询真的发生了**：打开一次「打开方式」菜单，然后看插件目录下有没有 `metrics.jsonl`，里面应出现
   `{"event":"query","associationClass":".xlsx",...,"ms":0.03}`。
   - 没有这个文件 = 菜单没有触发查询（可能你点的是「显示文件位置」或默认打开）。
   - 有文件但 `ms` 是几百毫秒 = 命中了首次查询（正常），再点一次同一个类型应降到 0.0x。
3. **看宿主启动后第一次查询是否发生在助手就绪前**：宿主启动 1.2 秒后开始编译助手，约 3–4 秒完成。这期间的查询会走官方实现（约 4 秒），之后就快了。等几秒再试。

## 变慢了 / 首次特别慢

首次查询某个文件类型需要向 Windows 枚举并取图标（0.05–0.25 秒），这是系统开销，不是插件引入的。换一个没用过的类型时也会出现一次。

## 助手进程相关

查有没有助手在跑（PowerShell）：

```powershell
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like '*helper.ps1*' } |
  Select-Object ProcessId, CreationDate, CommandLine
```

- **没有进程**：可能还没到预热时间，或启动失败。重启 DSH 再看；仍然没有就检查 DSH 宿主日志里有没有插件报错。
- **有多个进程**：每个 DSH 宿主实例各一个，正常。DSH 退出后仍在的话可以手动结束。
- **杀不掉 / 一直重生**：插件在 30 秒冷却后会尝试重启，连续失败则永久回退到官方实现（功能不受影响）。

## 助手启动失败

`helper.ps1` 依赖 Windows 自带的 PowerShell 5.1（`powershell.exe`）。如果系统里 PowerShell 被策略禁用（`-ExecutionPolicy Bypass` 也不允许）或被杀软拦截，助手起不来，插件全量回退——功能正常，只是慢。

验证方法（在插件目录下）：

```powershell
powershell.exe -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File .\helper.ps1
```

正常会立刻打印 `{"ready":true}` 并停在那里等待 stdin。按 Ctrl+C 结束。

## 想彻底清除

1. 插件管理里移除「打开方式加速」，重启 DSH；
2. 删除插件目录（`metrics.jsonl` 可以随时单独删，不影响功能）；
3. 确认没有残留的 `helper.ps1` 进程。

## 提交问题时请附上

- Windows 版本、DSH 版本；
- `metrics.jsonl` 最后 20 行；
- 助手进程是否在跑（上面的命令输出）。
