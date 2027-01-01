import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function loadClient(language = 'zh-CN', options = {}) {
  let definition
  const storage = new Map()
  const reloads = []
  const appended = []
  const head = {
    appendChild(node) { node.parentNode = { removeChild(child) { appended.splice(appended.indexOf(child), 1) } }; appended.push(node) },
  }
  const window = {
    __ModuleLoader__: { load(value) { definition = value } },
    navigator: { language },
    sessionStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null },
      setItem(key, value) { storage.set(key, String(value)) },
      removeItem(key) { storage.delete(key) },
    },
    location: { reload() { reloads.push(Date.now()) } },
  }
  const document = {
    head,
    createElement(tag) { return { tagName: tag.toUpperCase(), attributes: {}, textContent: '', parentNode: null, setAttribute(name, value) { this.attributes[name] = value } } },
  }
  const sandbox = { window, document, console, setTimeout, clearTimeout, Date, JSON, Promise, Object, Array, Number, String, Boolean, Math, Map, Set, Error, RegExp, fetch: options.fetch }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition !== undefined, 'client.js must register through window.__ModuleLoader__')
  const react = { createElement() { return null } }
  const plugin = definition.factory(id => { assert.equal(id, 'react'); return react })
  return { definition, plugin, storage, reloads, appended, window, document }
}

const fakeResponse = (status, payload) => ({ ok: status >= 200 && status < 300, status, async json() { return payload } })
const plain = value => JSON.parse(JSON.stringify(value))

test('registers the plugin tab, dictionaries, and style effect cleanly', () => {
  const { definition, plugin, appended } = loadClient('zh-CN')
  assert.equal(definition.id, '@gooftoken/dsh-update')
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])
  assert.equal(typeof plugin.apply, 'function')
  assert.deepEqual(Object.keys(plugin.__messages.zh).sort(), Object.keys(plugin.__messages.en).sort())
  for (const dictionary of Object.values(plugin.__messages)) {
    for (const [key, value] of Object.entries(dictionary)) assert.ok(typeof value === 'string' && value !== '', `${key} must be non-empty`)
  }
  const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  for (const key of Object.keys(plugin.__messages.zh)) {
    assert.deepEqual(placeholders(plugin.__messages.zh[key]), placeholders(plugin.__messages.en[key]), `${key} placeholders differ`)
  }

  let registeredLocale
  let boundNamespace
  let slotName
  let registration
  let component
  const cleanups = []
  const slots = {
    inject(name, callback) { slotName = name; return callback() },
    register(options, target) { registration = options; component = target; return () => {} },
  }
  const locale = {
    register(namespace, dictionaries) { registeredLocale = { namespace, dictionaries }; return () => {} },
    bind(namespace) { boundNamespace = namespace; return key => registeredLocale.dictionaries.zh[key] ?? key },
  }
  const ctx = {
    get(name) { return name === 'slots' ? slots : name === 'locale' ? locale : undefined },
    effect(factory) { cleanups.push(factory()) },
  }
  plugin.apply(ctx)
  assert.equal(registeredLocale.namespace, 'dsh-update')
  assert.deepEqual(plain(registeredLocale.dictionaries), plain(plugin.__messages))
  assert.equal(boundNamespace, 'dsh-update')
  assert.equal(slotName, 'plugins.tab')
  assert.deepEqual(plain(registration), plain({ name: 'plugins.tab', id: 'dsh-update', order: 20, locale: 'dsh-update', label: registration.label }))
  assert.equal(registration.label(), '全部更新')
  assert.equal(component, plugin.__test.Panel)
  assert.equal(appended.length, 1)
  assert.equal(appended[0].attributes['data-dsh-update'], '1')
  assert.ok(appended[0].textContent.includes('.dshu-root'))
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
  assert.equal(appended.length, 0)
})

test('summarizes hot reloads, manual restarts, partial failures, and completed restarts', () => {
  const { plugin } = loadClient()
  const zh = plugin.__test.makeTranslator('zh')
  const en = plugin.__test.makeTranslator('en')
  const hot = {
    phase: 'done',
    items: [
      { name: '@acme/a', status: 'updated', application: 'applied', from: '1.0.0', to: '1.1.0' },
      { name: '@acme/b', status: 'up-to-date', version: '2.0.0' },
      { name: '@acme/c', status: 'skipped', reason: 'git' },
    ],
    restart: { needed: false, requiredBy: [], outcome: 'hot-reloaded' },
  }
  const hotSummary = plugin.__test.summaryModel(hot, zh)
  assert.equal(hotSummary.headline, '已更新 1 个插件')
  assert.deepEqual(plain(hotSummary.counts), { updated: 1, upToDate: 1, skipped: 1, failed: 0 })
  assert.equal(hotSummary.countsLine, '已更新 1 · 已是最新 1 · 已跳过 1 · 失败 0')
  assert.equal(hotSummary.restartMessage, '更新已通过热重载生效。')
  assert.equal(hotSummary.restartTone, 'muted')
  assert.equal(hotSummary.errorMessage, null)

  const failed = {
    ...hot,
    items: [
      ...hot.items,
      { name: '@acme/d', status: 'failed', code: 'pending-builds', pendingBuilds: ['esbuild@1.0.0', 'sharp@2.0.0'], detail: 'ignored builds' },
    ],
    restart: { needed: true, requiredBy: ['@acme/a'], outcome: 'manual', reason: 'desktop' },
  }
  const failedSummary = plugin.__test.summaryModel(failed, zh)
  assert.equal(failedSummary.headline, '更新完成，1 个插件失败')
  assert.equal(failedSummary.restartMessage, '当前为桌面端运行环境，请使用应用自带的重启功能。')
  assert.equal(failedSummary.restartTone, 'warning')
  assert.equal(failedSummary.counts.failed, 1)
  assert.deepEqual(plain(plugin.__test.itemPresentation(failed.items[3], zh)), {
    label: '需要先批准构建脚本', tone: 'error', detail: '请先批准以下构建脚本后重试：esbuild@1.0.0, sharp@2.0.0 (ignored builds)',
  })
  assert.equal(plugin.__test.summaryModel({ phase: 'done', items: [], error: { code: 'list-failed', detail: 'profile unreadable' }, restart: { outcome: 'none' } }, zh).headline, '无法读取插件列表')
  assert.equal(plugin.__test.summaryModel({ phase: 'done', items: [], error: { code: 'list-failed', detail: 'profile unreadable' } }, zh).errorMessage, 'profile unreadable')

  const current = plugin.__test.summaryModel({ phase: 'done', items: [{ name: '@acme/a', status: 'up-to-date' }], restart: { outcome: 'none' } }, en)
  assert.equal(current.headline, 'All plugins are up to date')
  assert.equal(current.restartMessage, null)
  assert.equal(plugin.__test.summaryModel({ phase: 'done', items: [], restart: { outcome: 'none' } }, en).headline, 'Nothing to update')
  assert.equal(plugin.__test.summaryModel({ phase: 'done', items: [{ name: '@acme/a', status: 'updated', application: 'applied' }], restart: { outcome: 'hot-reloaded' } }, en).headline, '1 plugin updated')

  const restarted = { ...hot, restart: { needed: true, requiredBy: ['@acme/a'], outcome: 'restart-completed' } }
  assert.equal(plugin.__test.summaryModel(restarted, zh).restartMessage, '全部更新已完成，DSH 已重启。')
  const fastRestart = plugin.__test.summaryModel({ phase: 'done', items: [], restart: { needed: true, requiredBy: [], outcome: 'restart-completed', completedWithoutDetails: true } }, zh)
  assert.equal(fastRestart.headline, '全部更新已完成，DSH 已重启。')
  assert.equal(fastRestart.restartMessage, null)
  assert.equal(fastRestart.countsLine, null)
  const pendingItem = { name: '@acme/a', status: 'updated', application: 'restart-required', from: '1.0.0', to: '1.1.0' }
  assert.deepEqual(plain(plugin.__test.itemPresentation(pendingItem, zh)), { label: '已更新，等待重启', tone: 'warning', detail: null })
  assert.deepEqual(plain(plugin.__test.itemPresentation(pendingItem, zh, true)), { label: '重启后已生效', tone: 'success', detail: null })
})

test('presents per-item states and version transitions', () => {
  const { plugin } = loadClient('en-US')
  const en = plugin.__test.makeTranslator('en')
  const present = item => plugin.__test.itemPresentation(item, en)
  assert.deepEqual(plain(present({ status: 'updated', application: 'applied' })), { label: 'Hot reloaded', tone: 'success', detail: null })
  assert.deepEqual(plain(present({ status: 'updated', application: 'overridden' })), { label: 'Updated (overridden)', tone: 'warning', detail: null })
  assert.deepEqual(plain(present({ status: 'updated', application: 'unknown' })), { label: 'Updated', tone: 'success', detail: null })
  assert.deepEqual(plain(present({ status: 'up-to-date' })), { label: 'Up to date', tone: 'muted', detail: null })
  assert.deepEqual(plain(present({ status: 'skipped', reason: 'git' })), { label: 'Skipped', tone: 'muted', detail: 'Git installs are not auto-updated' })
  assert.deepEqual(plain(present({ status: 'failed', code: 'restore-failed', detail: 'both failed' })), { label: 'Rollback failed; check Plugins', tone: 'error', detail: 'both failed' })
  assert.deepEqual(plain(present({ status: 'skipped', reason: 'local' })), { label: 'Skipped', tone: 'muted', detail: 'Local install; not auto-updated' })
  assert.deepEqual(plain(present({ status: 'failed', code: 'unknown-code' })), { label: 'Update failed', tone: 'error', detail: null })
  assert.deepEqual(plain(present({ status: 'other' })), { label: 'other', tone: 'muted', detail: null })
  assert.equal(plugin.__test.itemVersion({ from: '1.0.0', to: '1.1.0' }), '1.0.0 → 1.1.0')
  assert.equal(plugin.__test.itemVersion({ from: '1.0.0' }), '1.0.0 → ?')
  assert.equal(plugin.__test.itemVersion({ version: '2.0.0' }), '2.0.0')
  assert.equal(plugin.__test.itemVersion({}), null)
})

test('presents Web UI refresh as a manual outcome and resolves it only after the marker is acknowledged', () => {
  const { plugin } = loadClient()
  const zh = plugin.__test.makeTranslator('zh')
  const en = plugin.__test.makeTranslator('en')
  const webItem = { name: '@acme/web', status: 'updated', application: 'applied', webClient: true, from: '1.0.0', to: '2.0.0' }
  const pending = {
    phase: 'done', items: [webItem],
    restart: { needed: false, requiredBy: [], outcome: 'none' },
    uiRefresh: { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' },
  }
  assert.deepEqual(plain(plugin.__test.itemPresentation(webItem, zh)), { label: '已更新，刷新 Web UI 后生效', tone: 'warning', detail: null })
  assert.deepEqual(plain(plugin.__test.itemPresentation(webItem, zh, false, true)), { label: '刷新后已生效', tone: 'success', detail: null })
  assert.deepEqual(plain(plugin.__test.itemPresentation(webItem, zh, true, false)), { label: '重启后已生效', tone: 'success', detail: null })
  assert.equal(plugin.__test.needsUiRefresh(pending), true)
  assert.equal(plugin.__test.needsRestart(pending), false)
  const pendingSummary = plugin.__test.summaryModel(pending, zh)
  assert.equal(pendingSummary.refreshMessage, null)
  assert.equal(pendingSummary.restartMessage, null)

  const refreshed = plain(plugin.__test.withUiRefreshCompleted(pending))
  assert.deepEqual(refreshed.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'refreshed' })
  assert.equal(plugin.__test.needsUiRefresh(refreshed), false)
  const refreshedSummary = plugin.__test.summaryModel(refreshed, zh)
  assert.equal(refreshedSummary.refreshMessage, 'Web UI 已刷新，更新已生效。')
  assert.equal(refreshedSummary.refreshTone, 'muted')
  const waitingRestart = plain({ ...refreshed, restart: { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' } })
  assert.equal(plugin.__test.summaryModel(waitingRestart, zh).refreshMessage, 'Web UI 已刷新，界面更新已生效，仍需重启 DSH。')
  assert.equal(plugin.__test.summaryModel(waitingRestart, en).refreshMessage, 'Web UI refreshed; interface updates are live. DSH still needs a restart.')
  assert.equal(plugin.__test.summaryModel({ ...refreshed, restart: { needed: true, requiredBy: ['@acme/web'], outcome: 'restart-completed' } }, zh).refreshMessage, null)

  const hotItem = { name: '@acme/host', status: 'updated', application: 'applied', from: '1.0.0', to: '1.1.0' }
  assert.deepEqual(plain(plugin.__test.itemPresentation(hotItem, zh)), { label: '已热重载', tone: 'success', detail: null })
})

test('keeps restart pending as its own manual action with the exact warning copy', () => {
  const { plugin } = loadClient()
  const zh = plugin.__test.makeTranslator('zh')
  const pending = {
    phase: 'done',
    items: [{ name: '@acme/restart', status: 'updated', application: 'restart-required', from: '1.0.0', to: '2.0.0' }],
    restart: { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' },
    uiRefresh: { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' },
  }
  assert.equal(plugin.__test.needsRestart(pending), true)
  assert.equal(plugin.__test.needsUiRefresh(pending), true)
  assert.equal(plugin.__test.summaryModel(pending, zh).restartMessage, null)
  assert.equal(plugin.__test.needsRestart({ ...pending, restart: { ...pending.restart, outcome: 'manual', reason: 'desktop' } }), false)
  assert.equal(plugin.__test.needsRestart({ ...pending, restart: { ...pending.restart, outcome: 'restarting' } }), false)
  assert.equal(plugin.__messages.zh['action.refresh.warning'], '刷新WebUI会打断正在进行的压缩操作，但不会打断会话')
  assert.equal(plugin.__messages.zh['action.restart.warning'], '会打断所有会话')
  assert.equal(zh('action.refresh.confirm'), '确认刷新')
  assert.equal(zh('action.restart.confirm'), '确认重启')
  assert.equal(zh('action.cancel'), '取消')
  assert.equal(plugin.__messages.en['action.refresh.confirm'], 'Confirm refresh')
  assert.equal(plugin.__messages.en['action.restart.confirm'], 'Confirm restart')
})

test('reports measured progress and an indeterminate discovery state', () => {
  const { plugin } = loadClient()
  const zh = plugin.__test.makeTranslator('zh')
  const progress = job => plugin.__test.progressModel(job, zh)
  assert.deepEqual(plain(progress({ phase: 'checking', total: 0, completed: 0, current: null })), {
    text: '正在检查更新…', count: '已完成 0 / 0', percent: 0, indeterminate: true,
  })
  assert.equal(progress({ phase: 'updating', total: 2, completed: 0, current: { name: '@acme/a', action: 'checking' } }).text, '正在检查 @acme/a…')
  const updating = progress({ phase: 'updating', total: 2, completed: 1, current: { name: '@acme/b', action: 'updating', from: '1.0.0', to: '2.0.0' } })
  assert.deepEqual(plain(updating), { text: '正在更新 @acme/b：1.0.0 → 2.0.0', count: '已完成 1 / 2', percent: 50, indeterminate: false })
  assert.equal(progress({ phase: 'updating', total: 1, completed: 0, current: { name: '@acme/b', action: 'updating', to: '2.0.0' } }).text, '正在更新 @acme/b → 2.0.0')
  assert.deepEqual(plain(progress({ phase: 'restarting', total: 2, completed: 2, current: null })), {
    text: '更新已完成，正在重启 DSH…', count: '', percent: 100, indeterminate: false,
  })
})

test('backs off status polling and keeps retrying instead of abandoning a running job', () => {
  const { plugin } = loadClient()
  assert.deepEqual([1, 2, 3, 4, 10].map(plugin.__test.retryDelay), [500, 1000, 2000, 4000, 4000])
  assert.equal(plugin.__messages.zh['error.reconnecting'], '状态连接中断，正在自动重试…')
})

test('keeps status text high-contrast and indeterminate progress stable without motion', () => {
  const { plugin } = loadClient()
  const css = plugin.__test.CSS
  for (const tone of ['success', 'warning', 'error']) {
    const rule = css.split('\n').find(line => line.startsWith(`.dshu-tag-${tone}{`))
    assert.ok(rule !== undefined, `${tone} tag rule exists`)
    assert.match(rule, /color:var\(--dsw-alias-label-primary/)
    assert.doesNotMatch(rule, /(?<!-)\bcolor:var\(--dsw-alias-state-/)
  }
  assert.match(css, /\.dshu-indeterminate \.dshu-progress-bar\{[^}]*width:100%;[^}]*repeating-linear-gradient/)
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce)'))
  assert.match(reduced, /\.dshu-indeterminate \.dshu-progress-bar\{animation:none\}/)
  assert.doesNotMatch(reduced, /width:100%/)
  assert.match(css, /\.dshu-tag\{[^}]*overflow-wrap:anywhere/)
  assert.match(css, /\.dshu-action-warning\{[^}]*color:var\(--dsw-alias-label-primary/)
})

test('uses defined host font tokens and consistent capsule geometry for every status', () => {
  const { plugin } = loadClient()
  const css = plugin.__test.CSS
  assert.match(css, /\.dshu-root\{[^}]*font-family:var\(--dsw-font-family,system-ui,sans-serif\)/)
  assert.match(css, /\.dshu-root\{[^}]*font-size:13px/)
  assert.doesNotMatch(css, /var\(--ds-font-family-base/)
  assert.match(css, /\.dshu-button\{[^}]*border-radius:var\(--dsw-radius-md,12px\)/)
  assert.match(css, /\.dshu-button\{[^}]*font-family:inherit;font-size:14px;line-height:22px/)
  assert.match(css, /\.dshu-item\{[^}]*align-items:start/)
  assert.match(css, /\.dshu-tag\{[^}]*align-self:start;justify-self:end;min-height:19px/)
  assert.match(css, /\.dshu-tag\{[^}]*border:0;border-radius:999px/)
  assert.match(css, /\.dshu-tag\{[^}]*background:color-mix\(in srgb,var\(--dsw-alias-label-secondary/)
  assert.match(css, /@media \(max-width:640px\)\{[\s\S]*\.dshu-tag\{justify-self:start/)
  for (const tone of ['success', 'warning', 'error']) {
    const rule = css.split('\n').find(line => line.startsWith(`.dshu-tag-${tone}{`))
    assert.ok(rule !== undefined, `${tone} keeps the shared capsule geometry`)
    assert.doesNotMatch(rule, /border-color/, 'tinted capsules stay as light as host status tags')
  }
  const confirmAt = source.indexOf("className: 'dshu-button dshu-confirm-confirm'")
  const cancelAt = source.indexOf("className: 'dshu-button dshu-button-secondary dshu-confirm-cancel'")
  assert.ok(confirmAt > 0 && cancelAt > confirmAt, 'DOM order matches the visible confirm-then-cancel order')
  assert.doesNotMatch(css, /\.dshu-confirm-(?:confirm|cancel)\{order:/)
})

test('calls the authenticated API and surfaces HTTP, busy, and network failures', async () => {
  const { plugin } = loadClient()
  const zh = plugin.__test.makeTranslator('zh')
  const calls = []
  const fetchImpl = async (url, init) => { calls.push([url, init]); return fakeResponse(200, { ok: true, bootId: 'boot-1', job: { phase: 'checking' } }) }
  assert.deepEqual(plain(await plugin.__test.startRequest(fetchImpl)), { ok: true, bootId: 'boot-1', job: { phase: 'checking' } })
  assert.deepEqual(plain(calls[0]), ['/api/dsh-update/start', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', cache: 'no-store',
  }])
  await plugin.__test.statusRequest(fetchImpl)
  assert.deepEqual(plain(calls[1]), ['/api/dsh-update/status', { method: 'GET', cache: 'no-store' }])
  assert.deepEqual(plain(await plugin.__test.restartRequest('job-1', fetchImpl)), { ok: true, bootId: 'boot-1', job: { phase: 'checking' } })
  assert.deepEqual(plain(calls[2]), ['/api/dsh-update/restart', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jobId":"job-1"}', cache: 'no-store',
  }])
  assert.deepEqual(plain(await plugin.__test.refreshRequest('job-1', fetchImpl)), { ok: true, bootId: 'boot-1', job: { phase: 'checking' } })
  assert.deepEqual(plain(calls[3]), ['/api/dsh-update/refresh', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jobId":"job-1"}', cache: 'no-store',
  }])

  await assert.rejects(
    plugin.__test.startRequest(async () => fakeResponse(409, { ok: false, code: 'BUSY', message: 'already running', bootId: 'boot-1', job: { phase: 'restarting' } })),
    error => error instanceof plugin.__test.HostError && error.code === 'BUSY' && error.status === 409 && error.payload.bootId === 'boot-1',
  )
  const busy = await plugin.__test.startRequest(async () => fakeResponse(409, { ok: false, code: 'BUSY', message: 'already running' })).catch(error => error)
  assert.equal(plugin.__test.startErrorMessage(busy, zh), '已有更新任务正在运行。')
  assert.equal(plugin.__test.startErrorMessage(new plugin.__test.HostError('ACTION_PENDING', 'confirm first'), zh), '请先确认当前的刷新或重启操作。')
  const network = await plugin.__test.startRequest(async () => { throw new Error('offline') }).catch(error => error)
  assert.equal(network.code, 'network')
  assert.equal(plugin.__test.startErrorMessage(network, zh), '网络请求失败，请检查 DSH 是否仍在运行。')
  const malformed = await plugin.__test.statusRequest(async () => ({ ok: false, status: 502, async json() { throw new SyntaxError('bad json') } })).catch(error => error)
  assert.deepEqual([malformed.code, malformed.status], ['http-502', 502])
  const internal = await plugin.__test.startRequest(async () => fakeResponse(500, { ok: false, message: 'boom' })).catch(error => error)
  assert.equal(plugin.__test.startErrorMessage(internal, zh), '无法开始更新。 boom')
  const restartNetwork = await plugin.__test.restartRequest('job-1', async () => { throw new Error('offline') }).catch(error => error)
  assert.equal(plugin.__test.restartErrorMessage(restartNetwork, zh), '网络请求失败，请检查 DSH 是否仍在运行。')
  const restartRefused = await plugin.__test.restartRequest('job-1', async () => fakeResponse(409, { ok: false, code: 'NOT_PENDING', message: 'no confirmed restart is pending' })).catch(error => error)
  assert.equal(plugin.__test.restartErrorMessage(restartRefused, zh), '无法执行重启，请稍后重试。 no confirmed restart is pending')
  assert.equal(plugin.__test.restartErrorMessage(new Error(''), zh), '无法执行重启，请稍后重试。')
})

test('defers DSH client module swaps while a batch is active and flushes only on release', async () => {
  const { plugin } = loadClient()
  const calls = []
  const entries = {
    sync(graph) { calls.push(['sync', this === entries, graph]); return Promise.resolve() },
    reload(id, rev) { calls.push(['reload', this === entries, id, rev]); return Promise.resolve() },
  }
  const gate = plugin.__test.createHmrGate(entries)
  assert.ok(gate !== null)
  assert.equal(gate.isPaused(), false)
  await entries.sync({ rev: 1 })
  await entries.reload('@acme/a', 'r1')
  assert.deepEqual(calls, [['sync', true, { rev: 1 }], ['reload', true, '@acme/a', 'r1']])

  gate.pause()
  assert.equal(gate.isPaused(), true)
  const blocked = entries.sync({ rev: 2 })
  assert.equal(typeof blocked.then, 'function')
  await blocked
  await entries.reload('@acme/a', 'r2')
  await entries.reload('@acme/a', 'r3')
  await entries.reload('@acme/b', 'r4')
  entries.sync({ rev: 4 })
  assert.equal(calls.length, 2, 'paused swaps never reach the host module controller')

  const releasing = gate.release()
  assert.equal(gate.isPaused(), false)
  await releasing
  assert.deepEqual(calls.slice(2), [
    ['sync', true, { rev: 4 }],
    ['reload', true, '@acme/a', 'r3'],
    ['reload', true, '@acme/b', 'r4'],
  ])

  gate.pause()
  entries.sync({ rev: 10 })
  entries.reload('@acme/a', 'r10')
  const beforeDiscard = calls.length
  await gate.release({ discard: true })
  assert.equal(calls.length, beforeDiscard, 'a restarted Host can drop the old graph')
  await gate.release()
  assert.equal(calls.length, beforeDiscard, 'release is idempotent')
})

test('restores the original client module methods only when no batch is holding them', async () => {
  const { plugin } = loadClient()
  const entries = { sync() { return Promise.resolve() }, reload() { return Promise.resolve() } }
  const originalSync = entries.sync
  const originalReload = entries.reload
  assert.equal(plugin.__test.createHmrGate(null), null)
  assert.equal(plugin.__test.createHmrGate({ sync: originalSync }), null)
  const gate = plugin.__test.createHmrGate(entries)
  assert.notEqual(entries.sync, originalSync)
  assert.notEqual(entries.reload, originalReload)
  gate.pause()
  assert.equal(gate.restore(), false)
  assert.notEqual(entries.sync, originalSync)
  await gate.release()
  assert.equal(gate.restore(), true)
  assert.equal(entries.sync, originalSync)
  assert.equal(entries.reload, originalReload)
})

test('holds the page only for active updates or a pending Web UI refresh', () => {
  const { plugin } = loadClient()
  const hold = plugin.__test.shouldHoldUiModules
  for (const phase of ['checking', 'updating', 'restarting']) assert.equal(hold({ phase }), true, phase)
  const web = { phase: 'done', uiRefresh: { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' } }
  assert.equal(hold(web), true)
  assert.equal(hold({ ...web, uiRefresh: { ...web.uiRefresh, outcome: 'refreshed' } }), false)
  assert.equal(hold({ ...web, uiRefresh: { needed: false, requiredBy: [], outcome: 'none' } }), false)
  assert.equal(hold({ phase: 'done', restart: { needed: true, requiredBy: ['@acme/host'], outcome: 'pending' } }), false)
  assert.equal(hold({ phase: 'idle' }), false)
  assert.equal(hold(null), false)
})

test('installs the refresh gate during apply and restores DSH methods when disposed', () => {
  const { plugin, appended } = loadClient()
  const entries = { sync() { return Promise.resolve() }, reload() { return Promise.resolve() } }
  const originalSync = entries.sync
  const originalReload = entries.reload
  const cleanups = []
  const ctx = {
    get(name) { return name === 'modules' ? { entries } : undefined },
    effect(factory) { const dispose = factory(); if (typeof dispose === 'function') cleanups.push(dispose) },
  }
  plugin.apply(ctx)
  assert.notEqual(entries.sync, originalSync)
  assert.notEqual(entries.reload, originalReload)
  assert.equal(appended.length, 1)
  for (const dispose of cleanups) dispose()
  assert.equal(entries.sync, originalSync)
  assert.equal(entries.reload, originalReload)
  assert.equal(appended.length, 0)
})

test('releases the held page after the Host settles even when the update tab is no longer mounted', async () => {
  let answer = { ok: true, bootId: 'boot-1', job: { phase: 'updating' } }
  const { plugin } = loadClient('zh-CN', { fetch: async () => fakeResponse(200, answer) })
  const applied = []
  const entries = {
    sync(graph) { applied.push(['sync', graph]); return Promise.resolve() },
    reload(id, rev) { applied.push(['reload', id, rev]); return Promise.resolve() },
  }
  const cleanups = []
  plugin.apply({
    get(name) { return name === 'modules' ? { entries } : undefined },
    effect(factory) { const dispose = factory(); if (typeof dispose === 'function') cleanups.push(dispose) },
  })
  plugin.__test.pauseUiModules()
  plugin.__test.armHmrReleaseWatch('boot-1')
  await entries.sync({ rev: 'final' })
  await entries.reload('@acme/web', 'r-final')
  assert.deepEqual(applied, [])
  await new Promise(resolve => setTimeout(resolve, 900))
  assert.deepEqual(applied, [], 'an active Host job keeps the page frozen')

  answer = { ok: true, bootId: 'boot-1', job: { phase: 'done', uiRefresh: { needed: false, requiredBy: [], outcome: 'none' } } }
  await new Promise(resolve => setTimeout(resolve, 900))
  assert.deepEqual(applied, [['sync', { rev: 'final' }], ['reload', '@acme/web', 'r-final']])
  await entries.sync({ rev: 'live-again' })
  assert.deepEqual(applied.at(-1), ['sync', { rev: 'live-again' }])
  for (const dispose of cleanups) dispose()
})
