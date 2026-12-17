/**
 * Stress demo: call the installed DSH's own official Windows association
 * reader concurrently, reproducing the per-request PowerShell launch.
 *
 * Run through the launcher (it gives us Electron-as-Node so the module inside
 * app.asar can be imported):
 *
 *   powershell -NoProfile -File demo/run-stress.ps1 -Count 24
 *
 * Or from a DSH session:
 *   $env:ELECTRON_RUN_AS_NODE='1'; & $env:DSH_NODE_EXECUTABLE demo/stress.mjs --n 24
 *
 * The plugin is deliberately bypassed: this calls `nativeFileApplications`
 * directly, the same function DSH's desktopFiles.applications invokes per
 * request. Nothing here modifies the system; temp files and monitor are removed.
 */
import { spawn } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

function parseArgs(argv) {
  const args = { n: 24, path: undefined, timeoutSeconds: 180, quiet: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--n' || arg === '-n' || arg === '--count') args.n = Number(next())
    else if (arg === '--path') args.path = next()
    else if (arg === '--timeout') args.timeoutSeconds = Number(next())
    else if (arg === '--quiet') args.quiet = true
    else if (arg === '--help' || arg === '-h') args.help = true
  }
  if (!Number.isInteger(args.n) || args.n < 1 || args.n > 500) args.help = true
  return args
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log('Usage: run-stress.ps1 -Count 24 [-Path C:\\some\\file.xlsx] [-TimeoutSeconds 180]')
  process.exit(0)
}

function resolveInstallDir() {
  const env = process.env.DSH_INSTALL_DIR
  if (env !== undefined && env.length > 0) return env
  const exe = process.execPath
  // Electron executable: <install>/DeepSeek Harness.exe
  const candidate = path.join(path.dirname(exe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh')
  if (existsSync(candidate)) return candidate
  throw new Error('DSH installation not found; run from a DSH session (DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE) or pass the launcher.')
}

const installDir = resolveInstallDir()
const nativeModule = path.resolve(installDir, '..', 'dsh-native-command', 'lib', 'index.js')
if (!existsSync(nativeModule)) throw new Error('dsh-native-command was not found at ' + nativeModule)
let dshVersion = 'unknown'
try { dshVersion = JSON.parse(readFileSync(path.join(installDir, 'package.json'), 'utf8')).version } catch { /* informative only */ }

console.log(`DSH ${dshVersion}  |  official nativeFileApplications  |  target: concurrent ${args.n} calls`)
const { nativeFileApplications } = await import(pathToFileURL(nativeModule).href)

let createdDir
let target = args.path
if (target === undefined) {
  createdDir = await mkdtemp(path.join(tmpdir(), 'dsh-assoc-stress-'))
  target = path.join(createdDir, 'demo.xlsx')
  await writeFile(target, '')
} else if (path.extname(target) === '') {
  throw new Error('target path needs a file extension, e.g. .xlsx')
}

// Long-lived monitor: one WMI poll every ~150 ms, reports the pids whose
// command line carries the per-request associations.ps1 file.
const monitorDir = await mkdtemp(path.join(tmpdir(), 'dsh-assoc-monitor-'))
const monitorScript = path.join(monitorDir, 'monitor.ps1')
const monitorSource = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$pattern = '[\\\\/]associations\\.ps1'",
  'while ($true) {',
  '  $all = Get-CimInstance Win32_Process -Filter "Name=\'powershell.exe\'"',
  '  $targets = @($all | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -match $pattern })',
  '  $pids = @($targets | ForEach-Object { [int]$_.ProcessId })',
  '  @{ count = $pids.Count; pids = $pids } | ConvertTo-Json -Compress',
  '  Start-Sleep -Milliseconds 50',
  '}',
].join('\r\n')
await writeFile(monitorScript, '\uFEFF' + monitorSource, 'utf8')

const monitor = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', monitorScript], {
  stdio: ['ignore', 'pipe', 'ignore'],
  windowsHide: true,
})
const seen = new Set()
let peak = 0
let samples = 0
let firstCountAt = null
const monitorLines = createInterface({ input: monitor.stdout })
monitorLines.on('line', (line) => {
  let frame
  try { frame = JSON.parse(line) } catch { return }
  samples += 1
  const pids = Array.isArray(frame.pids) ? frame.pids : []
  for (const pid of pids) seen.add(pid)
  if (pids.length > peak) peak = pids.length
  if (pids.length > 0 && firstCountAt === null) firstCountAt = Date.now()
  if (!args.quiet && samples % 5 === 0) process.stdout.write(`  [monitor] associations.ps1 running: ${pids.length} (peak ${peak}, seen ${seen.size})\n`)
})

// Give the monitor one polling interval to start before launching the storm.
await new Promise((resolve) => setTimeout(resolve, 600))

const abort = new AbortController()
const timeout = setTimeout(() => abort.abort(), args.timeoutSeconds * 1000)
const wallStart = performance.now()
const calls = Array.from({ length: args.n }, () => {
  const started = performance.now()
  return nativeFileApplications(target, abort.signal).then(
    (apps) => ({ ok: true, ms: performance.now() - started, apps: apps.length }),
    (error) => ({ ok: false, ms: performance.now() - started, error: String(error?.message ?? error) }),
  )
})
const results = await Promise.all(calls).catch((error) => [{ ok: false, error: String(error) }])
clearTimeout(timeout)
const wallMs = performance.now() - wallStart
// Let the last process exits become visible to the monitor before stopping it.
await new Promise((resolve) => setTimeout(resolve, 900))
monitor.kill()
monitorLines.close()

const ok = results.filter((item) => item.ok === true)
const failed = results.filter((item) => item.ok !== true)
console.log('')
console.log('========== 压测结果 / STRESS RESULT ==========')
console.log(`DSH 版本:              ${dshVersion}`)
console.log(`并发调用数:            ${args.n}`)
console.log(`峰值 associations.ps1: ${peak} 个进程同时运行`)
console.log(`观察到的不同进程 PID:  ${seen.size}`)
console.log(`墙钟耗时:              ${(wallMs / 1000).toFixed(2)} s`)
console.log(`成功返回:              ${ok.length}  |  失败/取消: ${failed.length}`)
if (ok.length > 0) console.log(`单次返回应用数:        ${ok[0].apps}`)
if (failed.length > 0) console.log(`首个错误:              ${failed[0].error}`)
console.log('==============================================')

if (createdDir !== undefined) await rm(createdDir, { recursive: true, force: true })
await rm(monitorDir, { recursive: true, force: true })
process.exit(failed.length > 0 ? 2 : 0)
