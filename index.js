/**
 * Fast file associations.
 *
 * The built-in path spawns `powershell.exe`, compiles the C# association
 * reader with `Add-Type`, enumerates the Shell handlers and extracts every
 * icon — per request, roughly 4 seconds on Windows. This plugin keeps one
 * helper process alive with that reader already compiled, caches one answer
 * per extension and one icon per application, and answers the existing
 * `session.workspacePathApplications` method from memory. The measurement is
 * in docs/DETAIL.md.
 *
 * The wrapper is deliberately transparent: it deletes itself on dispose, and
 * every failure (helper absent, crashed, slow, malformed answer) delegates the
 * very same call to the built-in implementation.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { appendFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'fast-file-associations'
/** The only Host service this plugin touches. */
export const inject = ['sessionController']

const HERE = dirname(fileURLToPath(import.meta.url))
const HELPER_SCRIPT = join(HERE, 'helper.ps1')
const METRICS_FILE = join(HERE, 'metrics.jsonl')

/** One answer per association class is reused for this long; a stale class is rebuilt in place. */
const CACHE_TTL_MS = 10 * 60 * 1000
/** A healthy helper answers in single-digit milliseconds; this only bounds a wedged process. */
const REQUEST_TIMEOUT_MS = 5000
const START_TIMEOUT_MS = 20_000
/** Bounded memory: one SPA answer carries ~56 KiB of icons. */
const MAX_CACHED_CLASSES = 256
/** A helper that dies repeatedly must not turn every click into a spawn storm. */
const RESTART_COOLDOWN_MS = 30_000
const WRAP = Symbol.for('dsh.fast-file-associations/wrap')

/**
 * The extension names an association class: the Shell associates by extension,
 * so `report.xlsx` and `budget.xlsx` share one answer.
 * @param path - absolute Host path reported by the file metadata.
 * @returns the dotted extension, or `undefined` when the name has none.
 */
function associationClassOf(path) {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : undefined
}

/** One JSON answer line matched to the request that asked for it. */
class Helper {
  /** @param {(error: unknown) => void} onFailure - called once per dead helper. */
  constructor(onFailure) {
    this.onFailure = onFailure
    this.child = undefined
    this.pending = []
    this.starting = undefined
    this.ready = false
    this.deadUntil = 0
    this.stderr = ''
  }

  get alive() {
    return this.ready && this.child !== undefined && this.child.exitCode === null && !this.child.killed
  }

  /**
   * Spawn the helper and resolve once its C# reader is compiled and it announced readiness.
   * Concurrent callers share one spawn.
   * @returns whether the helper can take requests.
   */
  async ensure() {
    if (this.alive) return true
    if (this.starting !== undefined) return this.starting
    if (Date.now() < this.deadUntil) return false
    this.starting = this.start().finally(() => { this.starting = undefined })
    return this.starting
  }

  start() {
    return new Promise((resolve) => {
      let child
      try {
        child = spawn('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', HELPER_SCRIPT,
        ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      } catch (_spawnFailure) {
        this.ready = false
        resolve(false)
        return
      }
      this.child = child
      this.ready = false
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.fail(new Error('helper did not become ready'))
        resolve(false)
      }, START_TIMEOUT_MS)
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          let payload
          try { payload = JSON.parse(line) } catch { payload = undefined }
          if (payload?.ready === true) {
            this.ready = true
            resolve(true)
            return
          }
          this.fail(new Error('helper announced itself with an unexpected line'))
          resolve(false)
          return
        }
        this.settle(line)
      })
      child.stderr.on('data', (chunk) => {
        this.stderr = (this.stderr + chunk.toString()).slice(-4000)
      })
      child.on('error', (error) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(false)
        }
        this.fail(error)
      })
      child.on('exit', (code) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(false)
        }
        this.fail(new Error(`helper exited with ${String(code)}`))
      })
    })
  }

  /** Hand one answer to the oldest request. */
  settle(line) {
    const request = this.pending.shift()
    if (request === undefined) return
    clearTimeout(request.timer)
    request.resolve(line)
  }

  /** Mark the helper unusable, release every waiter and tell the owner. */
  fail(error) {
    const wasReady = this.ready
    this.ready = false
    const pending = this.pending
    this.pending = []
    for (const request of pending) {
      clearTimeout(request.timer)
      request.resolve(undefined)
    }
    if (this.child !== undefined) {
      try { this.child.kill() } catch { /* already gone */ }
      this.child = undefined
    }
    if (wasReady || pending.length > 0) {
      this.deadUntil = Date.now() + RESTART_COOLDOWN_MS
      this.onFailure(error)
    }
  }

  /**
   * Send one command line and wait for its answer.
   * @param command - helper command, such as `L .xlsx`.
   * @returns the answer line, or `undefined` when the helper could not answer.
   */
  async request(command) {
    if (!this.alive) return undefined
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const index = this.pending.findIndex((entry) => entry.timer === timer)
        if (index !== -1) this.pending.splice(index, 1)
        resolve(undefined)
        this.fail(new Error(`helper timed out on ${command.split(' ')[0]}`))
      }, REQUEST_TIMEOUT_MS)
      this.pending.push({ resolve, timer })
      try {
        this.child.stdin.write(command + '\n')
      } catch (_writeFailure) {
        clearTimeout(timer)
        const index = this.pending.findIndex((entry) => entry.timer === timer)
        if (index !== -1) this.pending.splice(index, 1)
        resolve(undefined)
        this.fail(new Error('helper stdin was not writable'))
      }
    })
  }

  /** Stop the helper; EOF on stdin also ends it if this process disappears. */
  stop() {
    this.ready = false
    if (this.child !== undefined) {
      try { this.child.stdin.end() } catch { /* already closed */ }
      try { this.child.kill() } catch { /* already gone */ }
      this.child = undefined
    }
  }
}

/**
 * Validate one helper answer before it reaches the menu. The shape is the
 * `NativeFileApplication` contract the built-in parser enforces.
 * @param line - helper stdout line.
 * @returns the application list, or `undefined` when the answer is unusable.
 */
function parseApplications(line) {
  if (typeof line !== 'string' || line.length === 0) return undefined
  let value
  try { value = JSON.parse(line) } catch { return undefined }
  if (!Array.isArray(value)) return undefined
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return undefined
    if (typeof entry.id !== 'string' || entry.id.length === 0) return undefined
    if (typeof entry.name !== 'string') return undefined
    if (typeof entry.default !== 'boolean') return undefined
    if (entry.icon !== null && typeof entry.icon !== 'string') return undefined
  }
  return value
}

/**
 * Install the fast path on the live Session controller.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  const controller = ctx.sessionController
  if (controller === undefined || typeof controller.workspacePathApplications !== 'function') return
  // A reload applies a fresh module generation: undo the previous wrapper first.
  controller[WRAP]?.restore()

  const metrics = { lines: 0 }
  /** One compact line per answer; appending is fire-and-forget and never on the menu's path. */
  const record = (entry) => {
    metrics.lines += 1
    if (metrics.lines % 1000 === 0) {
      // Keep the log bounded: retire the previous generation instead of growing without limit.
      void rename(METRICS_FILE, `${METRICS_FILE}.1`).catch(() => {})
      return
    }
    void appendFile(METRICS_FILE, JSON.stringify(entry) + '\n').catch(() => {})
  }

  const helper = new Helper((error) => {
    record({ at: new Date().toISOString(), event: 'helper-failure', message: String(error?.message ?? error) })
  })
  /** association class → cached answer. */
  const answers = new Map()
  /** association class → in-flight answer, so ten cards of one type cost one helper call. */
  const inflight = new Map()

  const cached = (associationClass) => {
    const entry = answers.get(associationClass)
    if (entry === undefined) return undefined
    if (Date.now() - entry.at > CACHE_TTL_MS) return undefined
    return entry.apps
  }

  const remember = (associationClass, apps) => {
    answers.delete(associationClass)
    answers.set(associationClass, { at: Date.now(), apps })
    while (answers.size > MAX_CACHED_CLASSES) {
      const oldest = answers.keys().next()
      if (oldest.done === true) break
      answers.delete(oldest.value)
    }
  }

  /**
   * Ask the helper for one association class, sharing an in-flight request.
   * @returns the applications, or `undefined` when the helper could not answer.
   */
  const query = async (associationClass) => {
    const pending = inflight.get(associationClass)
    if (pending !== undefined) return pending
    const started = performance.now()
    const work = (async () => {
      if (!(await helper.ensure())) return undefined
      const command = cached(associationClass) === undefined && answers.has(associationClass)
        ? `R ${associationClass}`
        : `L ${associationClass}`
      const line = await helper.request(command)
      const apps = parseApplications(line)
      if (apps === undefined) return undefined
      remember(associationClass, apps)
      record({
        at: new Date().toISOString(),
        event: 'query',
        associationClass,
        applications: apps.length,
        bytes: line.length,
        ms: +(performance.now() - started).toFixed(3),
      })
      return apps
    })()
    inflight.set(associationClass, work)
    try {
      return await work
    } finally {
      inflight.delete(associationClass)
    }
  }

  const original = controller.workspacePathApplications
  const originalOpen = controller.openWorkspacePath
  /**
   * The Session Remote entry point, answered from the helper and otherwise
   * delegated unchanged.
   */
  const wrapped = async function workspacePathApplications(request, signal) {
    if (signal?.aborted === true) return original.call(controller, request, signal)
    const path = request?.path
    if (typeof path !== 'string' || path.length === 0) return original.call(controller, request, signal)
    const associationClass = associationClassOf(path)
    if (associationClass === undefined) return []
    const hit = cached(associationClass)
    if (hit !== undefined) return hit
    const apps = await query(associationClass)
    if (apps === undefined) return original.call(controller, request, signal)
    return apps
  }

  /**
   * Launch an explicitly chosen application through the warm helper.
   *
   * A default open is left to the built-in path: Windows already resolves it
   * through Explorer, and guessing at it here could start the file twice.
   */
  const wrappedOpen = async function openWorkspacePath(request, signal) {
    const path = request?.path
    const application = request?.application
    if (typeof originalOpen !== 'function') return undefined
    if (signal?.aborted === true || typeof path !== 'string' || path.length === 0) {
      return originalOpen.call(controller, request, signal)
    }
    if (request.action === 'reveal' || typeof application !== 'string' || application.length === 0) {
      return originalOpen.call(controller, request, signal)
    }
    const associationClass = associationClassOf(path)
    if (associationClass === undefined) return originalOpen.call(controller, request, signal)
    // Only an identifier this Host just reported may be launched, mirroring the built-in revalidation.
    const apps = cached(associationClass) ?? (await query(associationClass))
    if (apps === undefined || !apps.some((entry) => entry.id === application)) {
      return originalOpen.call(controller, request, signal)
    }
    const started = performance.now()
    const line = await helper.request(`O ${Buffer.from(path, 'utf8').toString('base64')} ${Buffer.from(application, 'utf8').toString('base64')}`)
    if (line === undefined) return originalOpen.call(controller, request, signal)
    let answer
    try { answer = JSON.parse(line) } catch { answer = undefined }
    if (answer?.opened !== true) {
      record({ at: new Date().toISOString(), event: 'open-fallback', application })
      return originalOpen.call(controller, request, signal)
    }
    record({
      at: new Date().toISOString(),
      event: 'open',
      associationClass,
      application,
      ms: +(performance.now() - started).toFixed(3),
    })
    return undefined
  }

  Object.defineProperty(controller, 'workspacePathApplications', {
    configurable: true,
    writable: true,
    value: wrapped,
  })
  if (typeof controller.openWorkspacePath === 'function') {
    Object.defineProperty(controller, 'openWorkspacePath', {
      configurable: true,
      writable: true,
      value: wrappedOpen,
    })
  }
  controller[WRAP] = {
    restore() {
      Reflect.deleteProperty(controller, 'workspacePathApplications')
      Reflect.deleteProperty(controller, 'openWorkspacePath')
      if (controller[WRAP] !== undefined) delete controller[WRAP]
    },
  }

  // Warm the reader while the Host is otherwise idle, so the first menu is already fast.
  const warmup = setTimeout(() => { void helper.ensure() }, 1200)

  ctx.effect(() => () => {
    clearTimeout(warmup)
    controller[WRAP]?.restore()
    helper.stop()
  }, 'fast-file-associations: helper lifetime')
}
