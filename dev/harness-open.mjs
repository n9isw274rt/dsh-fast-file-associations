/**
 * Exercises the explicit "open with" fast path against a harmless target:
 * a temporary .txt opened in Notepad, closed again by the caller.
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
const controller = {
  async workspacePathApplications() { builtIn += 1; throw new Error('BUILTIN_LIST_HIT') },
  async openWorkspacePath() { builtIn += 1; throw new Error('BUILTIN_OPEN_HIT') },
}
const disposers = []
plugin.apply({ sessionController: controller, effect: (factory) => { disposers.push(factory()) } })

await new Promise((resolve) => setTimeout(resolve, 9000))

const apps = await controller.workspacePathApplications({ path: target }, new AbortController().signal)
const notepad = apps.find((app) => /notepad\.exe$/i.test(app.id))
console.log('handlers for .txt:', apps.length, '| notepad id:', notepad?.id)
if (notepad === undefined) throw new Error('Notepad is not registered for .txt on this machine')

const started = performance.now()
const outcome = await controller.openWorkspacePath({ path: target, application: notepad.id }, new AbortController().signal)
console.log(`open with notepad: ${(performance.now() - started).toFixed(2)} ms | result:`, outcome, '| built-in calls:', builtIn)

// An identifier this Host never reported must not be launched by the helper.
try {
  await controller.openWorkspacePath({ path: target, application: 'C:\\Windows\\system32\\cmd.exe' }, new AbortController().signal)
  throw new Error('UNEXPECTED: unknown application was accepted')
} catch (error) {
  if (error.message !== 'BUILTIN_OPEN_HIT') throw error
  console.log('unknown application delegated to built-in: ok')
}

// A default open (no application) must stay on the built-in path.
try {
  await controller.openWorkspacePath({ path: target }, new AbortController().signal)
  throw new Error('UNEXPECTED: default open was answered by the helper')
} catch (error) {
  if (error.message !== 'BUILTIN_OPEN_HIT') throw error
  console.log('default open delegated to built-in: ok')
}

for (const dispose of disposers) dispose()
await rm(directory, { recursive: true, force: true })
console.log('note: close the Notepad window opened by this test')
process.exit(0)
