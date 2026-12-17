# 新会话演示提示词

把下面这段原样发给一个**新的 DSH 会话**（默认 24 并发，可把数字改成任意 1–500 的整数）：

> 请做一个只读的 Windows 性能演示，用来复现 DSH 官方「打开方式」的每次请求开销，不要修改任何系统文件关联或注册表。
>
> 1. 在 `D:\Project\dsh-fast-assoc` 下执行：
>    `powershell -NoProfile -ExecutionPolicy Bypass -File .\demo\run-stress.ps1 -Count 24 -TimeoutSeconds 180`
>    （如果当前机器没有这个目录，请先告诉我，不要自己乱找路径。）
> 2. 该脚本会并发调用 24 次 DSH 官方 `nativeFileApplications`，实时监控并统计同时运行的 `associations.ps1` 进程数。
> 3. 把输出中的 **DSH 版本、并发调用数、峰值 associations.ps1 进程数、观察到的不同 PID 数、墙钟耗时、成功/失败数** 整理成一个简短表格发给我，并说明这些进程来自官方实现每次请求启动 PowerShell 并 `Add-Type` 编译 C# 的路径。
> 4. 只跑一轮；结束后确认进程已经退出。不要重复轰炸，除非我明确要求再来一轮。

## 说明

- 默认 `-Count 24` 已经足够夸张；如果机器较弱可用 `-Count 12`，想更夸张可用 `-Count 48`（上限 500）。
- 脚本直接调用的是当前安装的 DSH 里的官方 `@deepseek-ai/dsh-native-command` 的 `nativeFileApplications`，不是插件自己的快速路径；因此**即使插件已启用也能复现官方慢路径**，用于演示基线。
- `-TimeoutSeconds 180` 到时会取消尚未返回的调用，避免无限等待。
- 脚本只会在系统临时目录创建空文件和一个监控脚本，结束后自动清理；不会打开任何应用、不写注册表。
- 想要在 CI/脚本里自己验证，用同样的 `run-stress.ps1 -Count N` 即可，输出段落是：
  `========== 压测结果 / STRESS RESULT ==========`。
