# 压测演示 / Stress demo

这个目录用于复现 DSH 官方 Windows「打开方式」查询的性能问题：

- `stress.mjs`：并发调用 DSH 安装包内的官方 `nativeFileApplications`，每次调用都会创建临时 `associations.ps1` 并启动一个 `powershell.exe` 现场编译 C#；同时监控这些进程的数量。
- `run-stress.ps1`：PowerShell 启动器，自动使用当前 `DSH_NODE_EXECUTABLE`（Electron 的 Node 模式）来加载 `app.asar` 内的官方模块。
- `PROMPT.md`：可复制到新 DSH 会话里的提示词。

## 直接运行

在 DSH 的 pwsh 工具里（或者任何设置了 `DSH_NODE_EXECUTABLE` 的 DSH 会话中）：

```powershell
cd D:\Project\dsh-fast-assoc
powershell -NoProfile -ExecutionPolicy Bypass -File .\demo\run-stress.ps1 -Count 24
```

常用参数：

| 参数 | 默认 | 说明 |
|---|---|---|
| `-Count` | 24 | 同时发起的官方查询数（1–500） |
| `-Path` | 临时 `demo.xlsx` | 用指定文件路径的扩展名；只读取扩展名，不打开文件 |
| `-TimeoutSeconds` | 180 | 取消尚未返回调用的上限 |

也可以不经过 PowerShell：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE 'D:\Project\dsh-fast-assoc\demo\stress.mjs' --n 24
```

## 输出示例

```
DSH 0.3.0-rc.3  |  official nativeFileApplications  |  target: concurrent 24 calls
...
========== 压测结果 / STRESS RESULT ==========
DSH 版本:              0.3.0-rc.3
并发调用数:            24
峰值 associations.ps1: 24 个进程同时运行
观察到的不同进程 PID:  24
墙钟耗时:              12.34 s
成功返回:              24  |  失败/取消: 0
==============================================
```

## 注意

- 这是一项压力演示，不是日常操作；24 个 PowerShell + `csc.exe` 会明显占用 CPU 和内存。
- 它直接调用官方导出函数，不经过插件包装，所以可以用于对比插件启停两种状态下的官方基线。
- 结束后脚本会停止自己的监控进程并清理临时文件；如果有异常残留，用
  `Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*associations.ps1*' }`
  检查。
