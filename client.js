window.__ModuleLoader__.load({
  id: 'dsh-fast-file-associations',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'fast-file-associations'
    const STATUS_ROUTE = 'fast-file-associations/status'
    const REFRESH_MS = 2000

    const zh = {
      nav: '打开方式加速',
      title: '打开方式加速',
      intro: '「打开方式」的处理器列表由常驻助手直接回答。这里只读显示当前运行状态，离开本页后停止刷新。',
      statusGroup: '运行状态',
      cacheGroup: '缓存与统计',
      active: '已激活',
      inactive: '未激活',
      mode: '工作模式',
      modeDesktop: 'desktopFiles（DSH 0.3）',
      modeLegacy: 'sessionController（DSH 0.2）',
      version: '插件版本',
      platform: '平台',
      pluginPid: '宿主进程',
      pluginUptime: '插件运行时长',
      helper: '助手进程',
      helperReady: '就绪',
      helperStarting: '启动中（首次编译约 3–4 秒）',
      helperCooldown: '重启冷却中',
      helperStopped: '已停止 / 启动失败',
      helperIdle: '尚未启动',
      helperDetail: 'PID {pid} · 运行 {uptime}',
      helperPending: '待处理指令',
      helperCache: '助手缓存',
      helperCacheValue: '{extensions} 个类型 · {icons} 个图标',
      helperNone: '—',
      hostCache: '扩展名缓存',
      hostCacheValue: '{n} / {max} 个类型',
      inflight: '进行中的查询',
      ttl: '缓存有效期',
      ttlValue: '{minutes} 分钟',
      queries: '查询总数',
      hits: '内存命中',
      misses: '查询助手（未命中）',
      fallbacks: '回退到官方实现',
      fallbackClasses: '回退类型',
      errors: '内部错误',
      opens: '指定应用打开',
      openFallbacks: '打开回退',
      lastQuery: '最近查询耗时',
      avgQuery: '平均查询耗时',
      openLatency: '最近打开耗时',
      lastClass: '最近查询类型',
      lastError: '最近错误',
      none: '—',
      loading: '正在读取状态…',
      failed: '读取状态失败：{message}',
      refresh: '刷新',
      updated: '更新于 {time} · 每 2 秒自动刷新',
      seconds: '{n} 秒',
      minutes: '{n} 分 {s} 秒',
      hours: '{h} 小时 {m} 分',
      openState: '开关',
    }

    const en = {
      nav: 'Fast file associations',
      title: 'Fast file associations',
      intro: 'The Open-with handler list is answered by a warm helper process. This view only reports status and stops polling when you leave the page.',
      statusGroup: 'Status',
      cacheGroup: 'Cache and counters',
      active: 'Active',
      inactive: 'Inactive',
      mode: 'Mode',
      modeDesktop: 'desktopFiles (DSH 0.3)',
      modeLegacy: 'sessionController (DSH 0.2)',
      version: 'Plugin version',
      platform: 'Platform',
      pluginPid: 'Host process',
      pluginUptime: 'Plugin uptime',
      helper: 'Helper process',
      helperReady: 'Ready',
      helperStarting: 'Starting (first compile takes 3–4 s)',
      helperCooldown: 'Restart cooldown',
      helperStopped: 'Stopped / failed to start',
      helperIdle: 'Not started',
      helperDetail: 'PID {pid} · up {uptime}',
      helperPending: 'Pending commands',
      helperCache: 'Helper cache',
      helperCacheValue: '{extensions} types · {icons} icons',
      helperNone: '—',
      hostCache: 'Extension cache',
      hostCacheValue: '{n} / {max} types',
      inflight: 'Queries in flight',
      ttl: 'Cache TTL',
      ttlValue: '{minutes} minutes',
      queries: 'Total queries',
      hits: 'Memory hits',
      misses: 'Helper queries (misses)',
      fallbacks: 'Fallbacks to built-in',
      fallbackClasses: 'Fallback types',
      errors: 'Internal errors',
      opens: 'Opens with chosen app',
      openFallbacks: 'Open fallbacks',
      lastQuery: 'Last query latency',
      avgQuery: 'Average query latency',
      openLatency: 'Last open latency',
      lastClass: 'Last queried type',
      lastError: 'Last error',
      none: '—',
      loading: 'Reading status…',
      failed: 'Could not read status: {message}',
      refresh: 'Refresh',
      updated: 'Updated at {time} · auto-refresh every 2 s',
      seconds: '{n} s',
      minutes: '{n} min {s} s',
      hours: '{h} h {m} min',
      openState: 'State',
    }

    const CSS = `
.ffa-section{width:100%;min-width:0;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:28px;padding:8px 0;box-sizing:border-box}
.ffa-title{margin:0 0 -4px;font-size:18px;font-weight:500;line-height:28px}
.ffa-intro{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:22px}
.ffa-group{display:flex;flex-direction:column;gap:10px;min-width:0}
.ffa-group-title{margin:0;font-size:13px;font-weight:500;line-height:22px}
.ffa-card{border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);min-width:0;padding:0 16px}
.ffa-row{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);font-size:13px;line-height:22px;min-height:22px}
.ffa-row-last{border-bottom:none}
.ffa-label{color:var(--dsw-alias-label-secondary);flex:none}
.ffa-value{color:var(--dsw-alias-label-primary);text-align:right;overflow-wrap:anywhere}
.ffa-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;vertical-align:1px;background:var(--dsw-alias-label-tertiary)}
.ffa-dot-ok{background:var(--dsw-alias-state-success-primary)}
.ffa-dot-bad{background:var(--dsw-alias-state-error-primary)}
.ffa-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:22px;overflow-wrap:anywhere}
.ffa-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.ffa-button{border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;padding:4px 10px;cursor:pointer}
.ffa-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.ffa-empty{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:22px;margin:0}
`

    function fmtMs(ms) {
      if (ms == null || !Number.isFinite(ms)) return '—'
      if (ms < 1) return ms.toFixed(2) + ' ms'
      if (ms < 1000) return ms.toFixed(0) + ' ms'
      return (ms / 1000).toFixed(2) + ' s'
    }

    function fmtDuration(ms, t) {
      if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
      const total = Math.floor(ms / 1000)
      if (total < 60) return t('seconds', { n: total })
      const minutes = Math.floor(total / 60)
      if (minutes < 60) return t('minutes', { n: minutes, s: total % 60 })
      const h = Math.floor(minutes / 60)
      return t('hours', { h, m: minutes % 60 })
    }

    function Row({ label, value, last, dot }) {
      return h('div', { className: 'ffa-row' + (last ? ' ffa-row-last' : '') }, [
        h('span', { className: 'ffa-label', key: 'l' }, label),
        h('span', { className: 'ffa-value', key: 'v' }, [
          dot ? h('span', { className: 'ffa-dot ' + (dot === true ? 'ffa-dot-ok' : dot === false ? 'ffa-dot-bad' : ''), key: 'd' }) : null,
          value,
        ]),
      ])
    }

    function Card({ title, rows, t }) {
      return h('section', { className: 'ffa-group' }, [
        h('h3', { className: 'ffa-group-title', key: 't' }, title),
        h('div', { className: 'ffa-card', key: 'c' },
          rows.map((row, index) => h(Row, { ...row, key: row.label, last: index === rows.length - 1 }))),
      ])
    }

    function FastFileAssociationsSection(props) {
      const t = props.t || ((key, vars) => {
        let text = (zh[key] ?? en[key] ?? key)
        if (vars) for (const [k, v] of Object.entries(vars)) text = text.replace('{' + k + '}', String(v))
        return text
      })
      const [snapshot, setSnapshot] = React.useState({ data: null, error: null, loading: true })
      const [refreshKey, setRefreshKey] = React.useState(0)

      React.useEffect(() => {
        let active = true
        let timer = null
        const tick = async () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            if (active) timer = setTimeout(tick, REFRESH_MS)
            return
          }
          try {
            const response = await fetch(STATUS_ROUTE, { method: 'GET', credentials: 'include', cache: 'no-store' })
            if (!response.ok) throw new Error('HTTP ' + response.status)
            const data = await response.json()
            if (active) setSnapshot({ data, error: null, loading: false })
          } catch (error) {
            if (active) setSnapshot((prev) => ({ data: prev.data, error: String(error?.message ?? error), loading: false }))
          }
          if (active) timer = setTimeout(tick, REFRESH_MS)
        }
        void tick()
        return () => {
          active = false
          if (timer !== null) clearTimeout(timer)
        }
      }, [refreshKey])

      if (snapshot.loading && snapshot.data === null) {
        return h('div', { className: 'ffa-section' }, [
          h('style', { key: 's' }, CSS),
          h('h2', { className: 'ffa-title', key: 't' }, t('title')),
          h('p', { className: 'ffa-empty', key: 'l' }, t('loading')),
        ])
      }

      const data = snapshot.data
      if (data === null) {
        return h('div', { className: 'ffa-section' }, [
          h('style', { key: 's' }, CSS),
          h('h2', { className: 'ffa-title', key: 't' }, t('title')),
          h('p', { className: 'ffa-error', key: 'e' }, t('failed', { message: snapshot.error || 'unknown error' })),
          h('div', { className: 'ffa-footer', key: 'f' }, [
            h('span', { key: 'x' }, ''),
            h('button', { type: 'button', className: 'ffa-button', key: 'b', onClick: () => setRefreshKey((n) => n + 1) }, t('refresh')),
          ]),
        ])
      }

      const { plugin, helper, cache, counters, latency } = data
      const modeText = (data.modes || []).map((mode) => mode === 'desktopFiles' ? t('modeDesktop') : mode === 'sessionController' ? t('modeLegacy') : mode).join(', ') || t('none')
      const helperStateKey = helper.state === 'ready' ? 'helperReady'
        : helper.state === 'starting' ? 'helperStarting'
          : helper.state === 'cooldown' ? 'helperCooldown'
            : helper.state === 'stopped' ? 'helperStopped' : 'helperIdle'
      const helperDetail = helper.pid != null
        ? ' · ' + t('helperDetail', { pid: helper.pid, uptime: fmtDuration(helper.uptimeMs, t) })
        : ''
      const helperValue = t(helperStateKey) + helperDetail
      const helperCache = helper.extensions != null
        ? t('helperCacheValue', { extensions: helper.extensions, icons: helper.icons ?? 0 })
        : t('helperNone')
      const fallbackTypes = (data.fallbackClasses || [])
        .map((item) => item.associationClass + ' ×' + item.count)
        .join('、')

      const statusRows = [
        { label: t('openState'), value: t(data.active ? 'active' : 'inactive'), dot: data.active === true },
        { label: t('mode'), value: modeText },
        { label: t('version'), value: plugin.version },
        { label: t('platform'), value: plugin.platform + ' · PID ' + plugin.pid },
        { label: t('pluginUptime'), value: fmtDuration(plugin.uptimeMs, t) },
        { label: t('helper'), value: helperValue, dot: helper.state === 'ready' ? true : helper.state === 'stopped' ? false : null },
        { label: t('helperPending'), value: String(helper.pending ?? 0) },
        { label: t('helperCache'), value: helperCache },
      ]
      const cacheRows = [
        { label: t('hostCache'), value: t('hostCacheValue', { n: cache.hostClasses, max: cache.maxClasses }) },
        { label: t('inflight'), value: String(cache.inflight) },
        { label: t('ttl'), value: t('ttlValue', { minutes: Math.round(cache.ttlMs / 60000) }) },
        { label: t('queries'), value: String(counters.queries) },
        { label: t('hits'), value: String(counters.hits) },
        { label: t('misses'), value: String(counters.misses) },
        { label: t('fallbacks'), value: String(counters.fallbacks) },
        { label: t('fallbackClasses'), value: fallbackTypes || t('none') },
        { label: t('errors'), value: String(counters.errors) },
        { label: t('opens'), value: String(counters.opens) },
        { label: t('openFallbacks'), value: String(counters.openFallbacks) },
        { label: t('lastQuery'), value: fmtMs(latency.lastMs) },
        { label: t('avgQuery'), value: fmtMs(latency.avgMs) },
        { label: t('openLatency'), value: fmtMs(latency.openLastMs) },
        { label: t('lastClass'), value: latency.lastClass ?? t('none') },
      ]
      if (data.lastError) {
        cacheRows.push({ label: t('lastError'), value: String(data.lastError) })
      }

      const updated = new Date(data.at).toLocaleTimeString()
      return h('div', { className: 'ffa-section' }, [
        h('style', { key: 'style' }, CSS),
        h('div', { key: 'head' }, [
          h('h2', { className: 'ffa-title', key: 'title' }, t('title')),
          h('p', { className: 'ffa-intro', key: 'intro' }, t('intro')),
        ]),
        h(Card, { key: 'status', title: t('statusGroup'), rows: statusRows, t }),
        h(Card, { key: 'cache', title: t('cacheGroup'), rows: cacheRows, t }),
        snapshot.error ? h('p', { className: 'ffa-error', key: 'read-error' }, t('failed', { message: snapshot.error })) : null,
        h('div', { className: 'ffa-footer', key: 'footer' }, [
          h('span', { key: 'updated' }, t('updated', { time: updated })),
          h('button', { type: 'button', className: 'ffa-button', key: 'refresh', onClick: () => setRefreshKey((n) => n + 1) }, t('refresh')),
        ]),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'fast-file-associations: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'fast-file-associations',
          order: 200,
          label: () => t('nav'),
          locale: NS,
        }, (props) => h(FastFileAssociationsSection, { ...props, t: props.t || t })))
      },
    }
  },
})
