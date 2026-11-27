/**
 * Loads the plugin exactly as the Host does (same module, same apply signature)
 * against a stub Session controller, then drives the wrapped method the way the
 * Remote layer would.
 *
 * Run: node dev/harness.mjs
 */
const entry = new URL('../index.js', import.meta.url).href
const plugin = await import(entry)

const calls = []
const controller = {
  async workspacePathApplications(request) {
    calls.push(request.path)
    throw new Error('BUILTIN_PATH_HIT')
  },
}
const disposers = []
const ctx = {
  sessionController: controller,
  effect(factory) {
    disposers.push(factory())
  },
}

console.log('plugin exports:', Object.keys(plugin).join(', '))
plugin.apply(ctx)
console.log('wrapped own property:', Object.hasOwn(controller, 'workspacePathApplications'))

const wrapped = controller.workspacePathApplications
const time = async (label, path) => {
  const started = performance.now()
  const apps = await wrapped({ path }, new AbortController().signal)
  const ms = performance.now() - started
  console.log(`${label.padEnd(34)} ${ms.toFixed(2).padStart(7)} ms   apps=${apps.length}  default=${apps.find((a) => a.default)?.name ?? '-'}`)
  return apps
}

console.log('waiting for the helper to warm up…')
await new Promise((resolve) => setTimeout(resolve, 9000))

const first = await time('first .xlsx (helper cold)', 'C:\\示例\\a.xlsx')
await time('same class, other file', 'C:\\示例\\b.xlsx')
await time('same class again', 'C:\\示例\\c.xlsx')
await time('second class .docx', 'C:\\示例\\d.docx')
await time('second class again', 'C:\\示例\\e.docx')
await time('no extension', 'C:\\示例\\LICENSE')

const shapes = first.every((app) =>
  typeof app.id === 'string' && typeof app.name === 'string' && typeof app.default === 'boolean'
  && (app.icon === null || app.icon.startsWith('data:image/png;base64,')))
console.log('result shape valid:', shapes)
console.log('built-in path calls:', calls.length)
if (calls.length !== 0) throw new Error('the built-in path was used while the helper was healthy')

for (const dispose of disposers) dispose()
console.log('own property after dispose:', Object.hasOwn(controller, 'workspacePathApplications'))
process.exit(0)
