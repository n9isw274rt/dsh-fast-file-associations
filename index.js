/**
 * Fast file associations for DeepSeek Harness (Windows).
 *
 * DSH's built-in Open-with path starts PowerShell and compiles a C# reader on
 * every request. This plugin keeps one helper process alive with that reader
 * already compiled, caches one answer per extension and one icon per
 * application, and answers the Host methods from memory.
 *
 * DSH 0.3 exposes the operations on `desktopFiles` (`applications` / `open`).
 * The previous `sessionController` methods are wrapped too when present, so the
 * same source works in 0.2.x profiles. Every failure delegates to the original
 * implementation; counters stay in memory and are read only by the settings
 * status route.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'fast-file-associations'

const HERE = dirname(fileURLToPath(import.meta.url))
const HELPER_SCRIPT = join(HERE, 'helper.ps1')
const PACKAGE_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version

const STATUS_PATH = '/fast-file-associations/status'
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
    this.readyAt = 0
    this.deadUntil = 0
    this.lastError = null
    this.stderr = ''
  }

  get alive() {
    return this.ready && this.child !== undefined && this.child.exitCode === null && !this.child.killed
  }

  /** Cheap in-memory description for the settings page. */
  describe(now = Date.now()) {
    let state = 'idle'
    if (this.alive) state = 'ready'
    else if (this.starting !== undefined) state = 'starting'
    else if (now < this.deadUntil) state = 'cooldown'
    else if (this.lastError !== null) state = 'stopped'
    return {
      state,
      pid: this.child?.pid ?? null,
      uptimeMs: this.alive && this.readyAt > 0 ? now - this.readyAt : null,
      lastError: this.lastError,
      deadUntil: now < this.deadUntil ? this.deadUntil : null,
    }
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
      } catch (error) {
        this.ready = false
        this.lastError = String(error?.message ?? error)
        resolve(false)
        return
      }
      this.child = child
      this.ready = false
      this.lastError = null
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
            this.readyAt = Date.now()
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
    this.readyAt = 0
    this.lastError = String(error?.message ?? error)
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
    this.readyAt = 0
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
 * Install the fast path on one Host service instance.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  const state = {
    startedAt: Date.now(),
    modes: new Set(),
  }
  const counters = {
    queries: 0,
    hits: 0,
    misses: 0,
    fallbacks: 0,
    errors: 0,
    opens: 0,
    openFallbacks: 0,
  }
  const latency = { lastMs: null, totalMs: 0, samples: 0, lastClass: null, lastAt: null }
  const openLatency = { lastMs: null, totalMs: 0, samples: 0 }
  let lastError = null
  /** association class → { count, at, reason }: which types fell back, and why. */
  const fallbackByClass = new Map()
  /** association class → last helper failure reason, consumed by the fallback branch. */
  const queryFailures = new Map()

  const helper = new Helper((error) => {
    lastError = String(error?.message ?? error)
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

  const noteLatency = (associationClass, started) => {
    const ms = performance.now() - started
    latency.lastMs = ms
    latency.totalMs += ms
    latency.samples += 1
    latency.lastClass = associationClass
    latency.lastAt = Date.now()
  }

  const recordFallback = (associationClass, reason) => {
    const entry = fallbackByClass.get(associationClass) ?? { count: 0, at: 0, reason: null }
    entry.count += 1
    entry.at = Date.now()
    if (typeof reason === 'string' && reason.length > 0) entry.reason = reason
    fallbackByClass.set(associationClass, entry)
  }

  /**
   * Ask the helper for one association class, sharing an in-flight request.
   * @returns the applications, or `undefined` when the helper could not answer.
   */
  const query = async (associationClass) => {
    const pending = inflight.get(associationClass)
    if (pending !== undefined) return pending
    const work = (async () => {
      if (!(await helper.ensure())) {
        queryFailures.set(associationClass, 'helper not ready')
        return undefined
      }
      const command = cached(associationClass) === undefined && answers.has(associationClass)
        ? `R ${associationClass}`
        : `L ${associationClass}`
      const line = await helper.request(command)
      const apps = parseApplications(line)
      if (apps === undefined) {
        let reason = 'helper returned an invalid answer'
        if (typeof line === 'string' && line.length > 0) {
          try {
            const parsed = JSON.parse(line)
            if (parsed !== null && typeof parsed === 'object' && typeof parsed.error === 'string') reason = parsed.error
          } catch { /* keep the generic reason */ }
        }
        queryFailures.set(associationClass, reason)
        return undefined
      }
      queryFailures.delete(associationClass)
      remember(associationClass, apps)
      return apps
    })()
    inflight.set(associationClass, work)
    try {
      return await work
    } finally {
      inflight.delete(associationClass)
    }
  }

  /**
   * Wrap a service that exposes the association query and the optional open operation.
   * @param controller - desktopFiles (0.3) or sessionController (0.2).
   * @param kind - diagnostic name shown on the settings page.
   */
  const installFastPath = (controller, kind) => {
    if (controller === undefined) return undefined
    const modern = kind === 'desktopFiles'
    const applicationsName = modern ? 'applications' : 'workspacePathApplications'
    const openName = modern ? 'open' : 'openWorkspacePath'
    if (typeof controller[applicationsName] !== 'function') return undefined
    // A reload applies a fresh module generation: undo the previous wrapper first.
    controller[WRAP]?.restore()

    const originalApplications = controller[applicationsName]
    const originalOpen = typeof controller[openName] === 'function' ? controller[openName] : undefined

    /**
     * The Host Remote entry point, answered from the helper and otherwise
     * delegated unchanged.
     */
    const wrappedApplications = async function applications(request, signal) {
      const started = performance.now()
      if (signal?.aborted === true) return originalApplications.call(controller, request, signal)
      const path = request?.path
      if (typeof path !== 'string' || path.length === 0) return originalApplications.call(controller, request, signal)
      const associationClass = associationClassOf(path)
      if (associationClass === undefined) return []
      counters.queries += 1
      try {
        const hit = cached(associationClass)
        if (hit !== undefined) {
          counters.hits += 1
          noteLatency(associationClass, started)
          return hit
        }
        const apps = await query(associationClass)
        if (apps === undefined) {
          counters.fallbacks += 1
          recordFallback(associationClass, queryFailures.get(associationClass))
          return originalApplications.call(controller, request, signal)
        }
        counters.misses += 1
        noteLatency(associationClass, started)
        return apps
      } catch (error) {
        counters.errors += 1
        counters.fallbacks += 1
        const message = String(error?.message ?? error)
        lastError = message
        recordFallback(associationClass, message)
        return originalApplications.call(controller, request, signal)
      }
    }

    /**
     * Launch an explicitly chosen application through the warm helper.
     *
     * A default open and reveal are left to the built-in path: Windows already
     * resolves the default through Explorer, and guessing at it here could
     * start the file twice.
     */
    const wrappedOpen = async function open(request, signal) {
      const path = request?.path
      const application = request?.application
      if (originalOpen === undefined) return undefined
      if (signal?.aborted === true || typeof path !== 'string' || path.length === 0) {
        return originalOpen.call(controller, request, signal)
      }
      if (request.action === 'reveal' || typeof application !== 'string' || application.length === 0) {
        return originalOpen.call(controller, request, signal)
      }
      const associationClass = associationClassOf(path)
      if (associationClass === undefined) return originalOpen.call(controller, request, signal)
      const started = performance.now()
      try {
        // Only an identifier this Host just reported may be launched, mirroring the built-in revalidation.
        const apps = cached(associationClass) ?? (await query(associationClass))
        if (apps === undefined || !apps.some((entry) => entry.id === application)) {
          counters.openFallbacks += 1
          return originalOpen.call(controller, request, signal)
        }
        const line = await helper.request(`O ${Buffer.from(path, 'utf8').toString('base64')} ${Buffer.from(application, 'utf8').toString('base64')}`)
        if (line === undefined) {
          counters.openFallbacks += 1
          return originalOpen.call(controller, request, signal)
        }
        let answer
        try { answer = JSON.parse(line) } catch { answer = undefined }
        if (answer?.opened !== true) {
          counters.openFallbacks += 1
          return originalOpen.call(controller, request, signal)
        }
        counters.opens += 1
        const ms = performance.now() - started
        openLatency.lastMs = ms
        openLatency.totalMs += ms
        openLatency.samples += 1
        // 0.3's DesktopFiles.open reports { opened: true }; 0.2's opener is void.
        return modern ? { opened: true } : undefined
      } catch (error) {
        counters.errors += 1
        counters.openFallbacks += 1
        lastError = String(error?.message ?? error)
        return originalOpen.call(controller, request, signal)
      }
    }

    Object.defineProperty(controller, applicationsName, {
      configurable: true,
      writable: true,
      value: wrappedApplications,
    })
    if (originalOpen !== undefined) {
      Object.defineProperty(controller, openName, {
        configurable: true,
        writable: true,
        value: wrappedOpen,
      })
    }
    state.modes.add(kind)
    const record = {
      kind,
      restore() {
        if (controller[WRAP] !== record) return
        Reflect.deleteProperty(controller, applicationsName)
        if (originalOpen !== undefined) Reflect.deleteProperty(controller, openName)
        delete controller[WRAP]
        state.modes.delete(kind)
      },
    }
    controller[WRAP] = record
    return record
  }

  /** Snapshot for the settings page; no disk IO and no helper spawn. */
  const statusSnapshot = async () => {
    const now = Date.now()
    let helperStats
    if (helper.alive) {
      const line = await helper.request('S')
      if (typeof line === 'string') {
        try { helperStats = JSON.parse(line) } catch { helperStats = undefined }
      }
    }
    return {
      ok: true,
      at: now,
      plugin: {
        name: 'dsh-fast-file-associations',
        version: PACKAGE_VERSION,
        platform: process.platform,
        pid: process.pid,
        startedAt: state.startedAt,
        uptimeMs: now - state.startedAt,
      },
      active: state.modes.size > 0,
      modes: [...state.modes],
      helper: {
        ...helper.describe(now),
        pending: helper.pending.length,
        extensions: helperStats?.extensions ?? null,
        icons: helperStats?.icons ?? null,
        names: helperStats?.names ?? null,
      },
      cache: {
        hostClasses: answers.size,
        maxClasses: MAX_CACHED_CLASSES,
        ttlMs: CACHE_TTL_MS,
        inflight: inflight.size,
      },
      counters: { ...counters },
      latency: {
        lastMs: latency.lastMs,
        avgMs: latency.samples > 0 ? latency.totalMs / latency.samples : null,
        samples: latency.samples,
        lastClass: latency.lastClass,
        lastAt: latency.lastAt,
        openLastMs: openLatency.lastMs,
        openAvgMs: openLatency.samples > 0 ? openLatency.totalMs / openLatency.samples : null,
      },
      fallbackClasses: [...fallbackByClass.entries()].map(([associationClass, entry]) => ({
        associationClass,
        count: entry.count,
        at: entry.at,
        reason: entry.reason,
      })),
      lastError,
    }
  }

  // Route for the settings page only. It is read-only and requires an owner Peer.
  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: STATUS_PATH,
      handler: async (req, res, peer) => {
        if (peer?.principal.kind !== 'owner') {
          res.statusCode = 403
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: 'owner access required' }))
          return
        }
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify(await statusSnapshot()))
      },
    }), `fast-file-associations: GET ${STATUS_PATH}`)
  })

  // DSH 0.3: file operations live on the desktopFiles service.
  ctx.inject(['desktopFiles'], (scope) => {
    const record = installFastPath(scope.desktopFiles, 'desktopFiles')
    if (record !== undefined) {
      scope.effect(() => () => record.restore(), 'fast-file-associations: desktopFiles wrapper')
    }
  })

  // DSH 0.2 compatibility: the same operations lived on sessionController.
  ctx.inject(['sessionController'], (scope) => {
    const controller = scope.sessionController
    if (controller !== undefined && typeof controller.workspacePathApplications === 'function') {
      const record = installFastPath(controller, 'sessionController')
      if (record !== undefined) {
        scope.effect(() => () => record.restore(), 'fast-file-associations: sessionController wrapper')
      }
    }
  })

  // Warm the reader while the Host is otherwise idle, so the first menu is already fast.
  const warmup = setTimeout(() => { void helper.ensure() }, 1200)
  ctx.effect(() => () => clearTimeout(warmup), 'fast-file-associations: warmup timer')
  ctx.effect(() => () => { helper.stop() }, 'fast-file-associations: helper lifetime')
}
