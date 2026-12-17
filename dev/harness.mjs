/**
 * Loads the plugin exactly as the Host does (same module, same apply signature)
 * against a stub 0.3 desktopFiles service, then drives the wrapped methods and
 * the status route the way the browser would.
 *
 * Run: node dev/harness.mjs
 */
const entry = new URL('../index.js', import.meta.url).href
const plugin = await import(entry)

const calls = []
const routes = new Map()
const desktopFiles = {
  async applications(request) {
    calls.push(request.path)
    throw new Error('BUILTIN_PATH_HIT')
  },
  async open(request) {
    calls.push(request.path)
    throw new Error('BUILTIN_OPEN_HIT')
  },
}
const webServer = {
  register(route) {
    routes.set(route.path, route)
    return () => routes.delete(route.path)
  },
}
const disposers = []
const services = { desktopFiles, webServer }
const makeScope = () => ({
  ...services,
  effect(factory) {
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
})
const ctx = {
  ...services,
  ...makeScope(),
  inject(deps, callback) {
    if (!deps.every((dep) => services[dep] !== undefined)) return undefined
    const scope = makeScope()
    callback(scope)
    return scope
  },
}

console.log('plugin exports:', Object.keys(plugin).join(', '))
plugin.apply(ctx)
console.log('wrapped applications/ open:', Object.hasOwn(desktopFiles, 'applications'), Object.hasOwn(desktopFiles, 'open'))
console.log('status route:', [...routes.keys()].join(', '))

const wrapped = desktopFiles.applications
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

const route = routes.get('/fast-file-associations/status')
if (!route) throw new Error('status route was not registered')
const response = { statusCode: 0, headers: {}, body: '' }
await route.handler(
  { method: 'GET', url: '/fast-file-associations/status' },
  {
    set statusCode(v) { response.statusCode = v },
    get statusCode() { return response.statusCode },
    setHeader(k, v) { response.headers[k] = v },
    end(body = '') { response.body = body },
  },
  { principal: { kind: 'owner' } },
)
const status = JSON.parse(response.body)
console.log('status route status:', response.statusCode, '| active:', status.active, '| modes:', status.modes.join(','))
console.log('status helper:', status.helper.state, '| counters:', JSON.stringify(status.counters))
console.log('status cache:', JSON.stringify(status.cache), '| latency last/avg:', status.latency.lastMs, status.latency.avgMs)

for (const dispose of disposers) dispose()
console.log('own properties after dispose:', Object.hasOwn(desktopFiles, 'applications'), Object.hasOwn(desktopFiles, 'open'))
process.exit(0)
