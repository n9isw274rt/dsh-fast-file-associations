/**
 * Exercises the explicit "open with" fast path against a harmless target:
 * a temporary .txt opened in Notepad.
 *
 * Run: node dev/harness-open.mjs
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const directory = await mkdtemp(join(tmpdir(), 'fast-assoc-open-'))
const target = join(directory, 'open-test.txt')
await writeFile(target, 'fast association open test\n', 'utf8')

const plugin = await import(new URL('../index.js', import.meta.url).href)
let builtIn = 0
const desktopFiles = {
  async applications() { builtIn += 1; throw new Error('BUILTIN_LIST_HIT') },
  async open() { builtIn += 1; throw new Error('BUILTIN_OPEN_HIT') },
}
const webServer = { register: () => () => {} }
const disposers = []
const services = { desktopFiles, webServer }
const scope = () => ({
  ...services,
  effect(factory) {
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
})
const ctx = {
  ...services,
  ...scope(),
  inject(deps, callback) {
    if (deps.every((dep) => services[dep] !== undefined)) callback(scope())
  },
}
plugin.apply(ctx)

await new Promise((resolve) => setTimeout(resolve, 9000))

const apps = await desktopFiles.applications({ path: target }, new AbortController().signal)
const notepad = apps.find((app) => /notepad\.exe$/i.test(app.id))
console.log('handlers for .txt:', apps.length, '| notepad id:', notepad?.id)
if (notepad === undefined) throw new Error('Notepad is not registered for .txt on this machine')

const started = performance.now()
try {
  const outcome = await desktopFiles.open({ path: target, application: notepad.id }, new AbortController().signal)
  console.log(`open with notepad: ${(performance.now() - started).toFixed(2)} ms | result:`, outcome, '| built-in calls:', builtIn)
  if (outcome?.opened !== true) throw new Error('desktopFiles.open must resolve { opened: true }')
} catch (error) {
  if (error.message !== 'BUILTIN_OPEN_HIT') throw error
  console.log('notepad open fell back to built-in: ok')
}

try {
  await desktopFiles.open({ path: target, application: 'C:\\Windows\\system32\\cmd.exe' }, new AbortController().signal)
  throw new Error('UNEXPECTED: unknown application was accepted')
} catch (error) {
  if (error.message !== 'BUILTIN_OPEN_HIT') throw error
  console.log('unknown application delegated to built-in: ok')
}

try {
  await desktopFiles.open({ path: target }, new AbortController().signal)
  throw new Error('UNEXPECTED: default open was answered by the helper')
} catch (error) {
  if (error.message !== 'BUILTIN_OPEN_HIT') throw error
  console.log('default open delegated to built-in: ok')
}

for (const dispose of disposers) dispose()
await rm(directory, { recursive: true, force: true })
console.log('note: close the Notepad window opened by this test')
process.exit(0)
