/**
 * Proves the wrapper delegates to the built-in implementation when the helper
 * cannot start. Temporarily hides helper.ps1 for the duration of the run.
 *
 * Run: node dev/harness-fallback.mjs
 */
import { rename } from 'node:fs/promises'

const helperUrl = new URL('../helper.ps1', import.meta.url)
const hiddenUrl = new URL('../helper.ps1.hidden-for-test', import.meta.url)
await rename(helperUrl, hiddenUrl)

try {
  const plugin = await import(new URL('../index.js', import.meta.url).href)
  let builtIn = 0
  const desktopFiles = {
    async applications() {
      builtIn += 1
      throw new Error('BUILTIN_PATH_HIT')
    },
    async open() { throw new Error('BUILTIN_OPEN_HIT') },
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

  try {
    await desktopFiles.applications({ path: 'C:\\示例\\a.xlsx' }, new AbortController().signal)
    console.log('UNEXPECTED: answered without the helper')
    process.exitCode = 1
  } catch (error) {
    console.log('delegated to built-in:', error.message, '| built-in calls:', builtIn)
    if (builtIn !== 1) process.exitCode = 1
  }
  for (const dispose of disposers) dispose()
  console.log('own property after dispose:', Object.hasOwn(desktopFiles, 'applications'))
} finally {
  await rename(hiddenUrl, helperUrl)
}
process.exit(process.exitCode ?? 0)
