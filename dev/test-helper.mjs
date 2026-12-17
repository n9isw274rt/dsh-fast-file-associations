/**
 * Measures the helper process directly over its stdin/stdout protocol.
 *
 * Run: node dev/test-helper.mjs [path-to-helper.ps1]
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const script = process.argv[2] ?? fileURLToPath(new URL('../helper.ps1', import.meta.url))
console.log('helper:', script)

const child = spawn('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script,
], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })

const errors = []
child.stderr.on('data', (chunk) => errors.push(chunk.toString()))
const lines = createInterface({ input: child.stdout })
const waiting = []
lines.on('line', (line) => {
  const next = waiting.shift()
  if (next) next(line)
})

const started = performance.now()
await new Promise((resolve) => waiting.push(resolve))
console.log(`ready in ${(performance.now() - started).toFixed(0)} ms`)

function ask(command) {
  return new Promise((resolve) => {
    const at = performance.now()
    waiting.push((line) => resolve({ ms: performance.now() - at, line }))
    child.stdin.write(command + '\n')
  })
}

const cold = await ask('L .xlsx')
const warm1 = await ask('L .xlsx')
const warm2 = await ask('L .xlsx')
const rebuilt = await ask('R .xlsx')
const stats = await ask('S')
const unknown = await ask('Z nonsense')

const apps = JSON.parse(cold.line)
console.log('apps:', apps.length, '| first:', apps[0].id, '| default:', apps.find((a) => a.default)?.name)
console.log(`cold L .xlsx      ${cold.ms.toFixed(1)} ms  (${cold.line.length} bytes)`)
console.log(`warm L .xlsx      ${warm1.ms.toFixed(2)} ms`)
console.log(`warm L .xlsx      ${warm2.ms.toFixed(2)} ms`)
console.log(`R .xlsx (rebuild) ${rebuilt.ms.toFixed(1)} ms`)
console.log('S:', stats.line)
console.log('unknown command:', unknown.line)

for (const app of apps) {
  if (typeof app.id !== 'string' || typeof app.name !== 'string' || typeof app.default !== 'boolean') throw new Error('bad entry')
  if (app.icon !== null && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(app.icon)) throw new Error('bad icon')
}
console.log('shape validation: ok')
// Regression: these types have a handler whose GetName returns E_FAIL on some
// Windows installs; the helper must skip that entry and still return an array.
for (const ext of ['.html', '.zip', '.7z']) {
  const result = await ask(`L ${ext}`)
  const value = JSON.parse(result.line)
  if (!Array.isArray(value)) throw new Error(`${ext} did not return an application list: ${result.line.slice(0, 160)}`)
  console.log(`regression ${ext.padEnd(5)} apps=${value.length} (${result.ms.toFixed(1)} ms)`)
}
if (warm1.ms > 50) throw new Error('warm query is unexpectedly slow — is the extension cached?')
if (errors.length) console.log('stderr:', errors.join('').slice(0, 400))
child.stdin.end()
child.kill()
process.exit(0)
