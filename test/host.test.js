import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { ROUTE_REFRESH, ROUTE_RESTART, ROUTE_START, ROUTE_STATUS, __test, apply, confirmRefresh, confirmRestart } from '../src/index.js'

function jsonRequest(url, { method = 'POST', body = '{}', contentType = 'application/json' } = {}) {
  const headers = contentType === undefined ? {} : { 'content-type': contentType }
  return new Request(url, { method, headers, ...(method === 'GET' ? {} : { body }) })
}

function setup(pluginManager, appExit, clientModules, extra = {}) {
  const routes = []
  const cleanups = []
  const connection = {
    fetch: {
      register(route) {
        routes.push(route)
        return async () => {}
      },
    },
  }
  const scope = {
    get(name) { return name === 'connection' ? connection : extra[name] },
    effect(factory) { const dispose = factory(); cleanups.push(dispose); return dispose },
  }
  const ctx = {
    get(name, strict) {
      if (name === 'pluginEvents' && strict === false) return extra.pluginEvents
      return name === 'pluginManager' ? pluginManager : name === 'appExit' ? appExit : name === 'clientModules' ? clientModules : extra[name]
    },
    inject(names, callback) { assert.deepEqual(names, ['connection']); callback(scope) },
  }
  apply(ctx)
  return { routes, cleanups }
}

const waitFor = async (predicate, timeout = 2000) => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('condition timed out')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

beforeEach(() => { delete globalThis[__test.RUNTIME_KEY]; delete globalThis[Symbol.for('@gooftoken/dsh-update/runtime')] })

test('registers owner-only exact routes and validates start requests', async () => {
  let calls = 0
  const pluginManager = {
    async listBundles() { calls++; return [] },
    async listVersions() { calls++; throw new Error('unused') },
    async updateBundle() { calls++; throw new Error('unused') },
  }
  const { routes, cleanups } = setup(pluginManager, () => {})
  assert.deepEqual(routes.map(route => [route.path, route.methods, route.requestBody]), [
    [ROUTE_START, ['POST'], 'buffered'],
    [ROUTE_STATUS, ['GET'], 'buffered'],
    [ROUTE_RESTART, ['POST'], 'buffered'],
    [ROUTE_REFRESH, ['POST'], 'buffered'],
  ])
  assert.equal(cleanups.length, 4)
  const [startRoute] = routes
  assert.equal((await startRoute.fetch(jsonRequest('http://local/x', { contentType: 'text/plain' }))).status, 415)
  assert.equal((await startRoute.fetch(jsonRequest('http://local/x', { body: '{' }))).status, 400)
  assert.equal((await startRoute.fetch(jsonRequest('http://local/x', { body: '[]' }))).status, 400)
  const restartRoute = routes.find(route => route.path === ROUTE_RESTART)
  const refreshRoute = routes.find(route => route.path === ROUTE_REFRESH)
  assert.equal((await restartRoute.fetch(jsonRequest('http://local/x', { contentType: 'text/plain' }))).status, 415)
  assert.equal((await restartRoute.fetch(jsonRequest('http://local/x', { body: 'null' }))).status, 400)
  assert.equal((await restartRoute.fetch(jsonRequest('http://local/x', { body: '{}' }))).status, 400)
  assert.equal((await restartRoute.fetch(jsonRequest('http://local/x', { body: JSON.stringify({ jobId: '' }) }))).status, 400)
  assert.equal((await refreshRoute.fetch(jsonRequest('http://local/x', { contentType: 'text/plain' }))).status, 415)
  assert.equal((await refreshRoute.fetch(jsonRequest('http://local/x', { body: 'null' }))).status, 400)
  assert.equal((await refreshRoute.fetch(jsonRequest('http://local/x', { body: JSON.stringify({ jobId: '' }) }))).status, 400)
  assert.equal(calls, 0)
})

test('runs one job at a time, exposes status, and survives a plugin re-apply with the same runtime', async () => {
  let releaseList
  const listGate = new Promise(resolve => { releaseList = resolve })
  const pluginManager = {
    async listBundles() { await listGate; return [{ name: '@acme/one', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' }] },
    async listVersions() { return { status: 'listed', installed: '1.0.0', registry: 'https://registry.example/', versions: [{ version: '1.1.0', bundle: true, prerelease: false, tags: [] }] } },
    async updateBundle() { return { from: '1.0.0', to: '1.1.0', step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: '@acme/one@1.1.0' } } },
  }
  const first = setup(pluginManager, () => {})
  const start = first.routes.find(route => route.path === ROUTE_START)
  const started = await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(started.status, 200)
  const answer = await started.json()
  assert.equal(answer.ok, true)
  assert.equal(typeof answer.bootId, 'string')
  assert.equal(typeof answer.job.jobId, 'string')

  const busy = await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(busy.status, 409)
  assert.equal((await busy.json()).code, 'BUSY')
  releaseList()

  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  const second = setup(pluginManager, () => {})
  const secondStatus = second.routes.find(route => route.path === ROUTE_STATUS)
  const snapshot = await (await secondStatus.fetch(new Request('http://local/api/dsh-update/status'))).json()
  assert.equal(snapshot.bootId, answer.bootId)
  assert.equal(snapshot.job.jobId, answer.job.jobId)
  assert.equal(snapshot.job.phase, 'done')
  assert.equal(snapshot.job.restart.outcome, 'hot-reloaded')
  assert.equal(snapshot.job.items[0].status, 'updated')

  const next = await second.routes.find(route => route.path === ROUTE_START).fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(next.status, 200)
  const nextAnswer = await next.json()
  assert.notEqual(nextAnswer.job.jobId, answer.job.jobId)
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
})

test('status begins idle and reports batch completion errors', async () => {
  const pluginManager = { async listBundles() { throw new Error('cannot read profile') }, async listVersions() { throw new Error('unused') }, async updateBundle() { throw new Error('unused') } }
  const { routes } = setup(pluginManager, () => {})
  const status = routes.find(route => route.path === ROUTE_STATUS)
  const idle = await (await status.fetch(new Request('http://local/api/dsh-update/status'))).json()
  assert.equal(idle.job.phase, 'idle')
  assert.equal(idle.job.jobId, null)
  const start = routes.find(route => route.path === ROUTE_START)
  assert.equal((await start.fetch(jsonRequest('http://local/api/dsh-update/start'))).status, 200)
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  const done = await (await status.fetch(new Request('http://local/api/dsh-update/status'))).json()
  assert.deepEqual([done.job.phase, done.job.error.code, done.job.error.detail], ['done', 'list-failed', 'cannot read profile'])
})

test('uses the live clientModules table to mark Web client updates for one refresh', async () => {
  const pluginManager = {
    async listBundles() {
      return [
        { name: '@acme/host', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' },
        { name: '@acme/web', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' },
      ]
    },
    async listVersions(_name) {
      return { status: 'listed', installed: '1.0.0', registry: 'https://registry.example/', versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: [] }] }
    },
    async updateBundle(name, to) {
      return { from: '1.0.0', to, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: `${name}@${to}` } }
    },
  }
  const clientModules = { clientPath(name) { return name === '@acme/web' ? '/plugins/web/client.js' : undefined } }
  const { routes } = setup(pluginManager, () => {}, clientModules)
  const start = routes.find(route => route.path === ROUTE_START)
  await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  const job = globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job
  assert.deepEqual(job.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' })
  assert.equal(job.restart.outcome, 'hot-reloaded')
  assert.equal(job.items.find(item => item.name === '@acme/host').webClient, undefined)
  assert.equal(job.items.find(item => item.name === '@acme/web').webClient, true)
})

test('leaves restart-required updates pending and restarts only after confirming the matching job', async () => {
  const pluginManager = {
    async listBundles() {
      return [{ name: '@acme/restart', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' }]
    },
    async listVersions() {
      return { status: 'listed', installed: '1.0.0', registry: 'https://registry.example/', versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: [] }] }
    },
    async updateBundle(_name, to) {
      return { from: '1.0.0', to, step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'host-module', stage: 'install', target: `@acme/restart@${to}` } }
    },
  }
  const { routes } = setup(pluginManager)
  const start = routes.find(route => route.path === ROUTE_START)
  const restartRoute = routes.find(route => route.path === ROUTE_RESTART)
  assert.equal((await start.fetch(jsonRequest('http://local/api/dsh-update/start'))).status, 200)
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  const runtime = globalThis[Symbol.for('@gooftoken/dsh-update/runtime')]
  const job = runtime.job
  assert.deepEqual(job.restart, { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' })

  const blocked = await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(blocked.status, 409)
  assert.equal((await blocked.json()).code, 'ACTION_PENDING')
  assert.equal(runtime.job, job)

  const stale = await restartRoute.fetch(jsonRequest('http://local/api/dsh-update/restart', { body: JSON.stringify({ jobId: 'another-job' }) }))
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).code, 'NOT_PENDING')
  assert.equal(runtime.job, job)

  const confirmed = await restartRoute.fetch(jsonRequest('http://local/api/dsh-update/restart', { body: JSON.stringify({ jobId: job.jobId }) }))
  assert.equal(confirmed.status, 200)
  const answer = await confirmed.json()
  assert.equal(answer.ok, true)
  assert.equal(answer.bootId, runtime.bootId)
  assert.deepEqual([answer.job.phase, answer.job.restart.outcome, answer.job.restart.reason], ['done', 'manual', 'no-exit-hook'])
  assert.equal((await restartRoute.fetch(jsonRequest('http://local/api/dsh-update/restart', { body: JSON.stringify({ jobId: job.jobId }) }))).status, 409)
})

test('confirmRestart schedules once, keeps refresh independent, and maps unexpected failures to manual guidance', async () => {
  const pending = {
    jobId: 'job-1', phase: 'done', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
    total: 1, completed: 1, current: null, items: [],
    restart: { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' },
    uiRefresh: { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' },
  }
  const runtime = { bootId: 'boot-1', job: pending }
  let calls = 0
  const restart = {
    async restart() {
      calls++
      assert.equal(runtime.job.phase, 'restarting')
      assert.equal(runtime.job.restart.outcome, 'restarting')
      return { scheduled: true, outcome: 'restart-scheduled', relaunch: 'spawned' }
    },
  }
  assert.equal((await confirmRestart(runtime, restart, 'other-job')).code, 'NOT_PENDING')
  assert.equal(calls, 0)
  const confirmed = await confirmRestart(runtime, restart, 'job-1')
  assert.equal(calls, 1)
  assert.equal(confirmed.ok, true)
  assert.equal(confirmed.job.phase, 'restarting')
  assert.deepEqual(confirmed.job.uiRefresh, pending.uiRefresh)
  assert.deepEqual(confirmed.job.restart, { needed: true, requiredBy: ['@acme/restart'], outcome: 'restart-scheduled', relaunch: 'spawned' })
  assert.equal((await confirmRestart(runtime, restart, 'job-1')).code, 'NOT_PENDING')
  assert.equal(calls, 1)

  runtime.job = pending
  const failed = await confirmRestart(runtime, { async restart() { throw new Error('controller exploded') } }, 'job-1')
  assert.equal(failed.ok, true)
  assert.deepEqual([failed.job.phase, failed.job.restart.outcome, failed.job.restart.reason, failed.job.restart.detail], ['done', 'manual', 'restart-error', 'controller exploded'])
})

test('holds host client-update publication during a batch and releases it when no refresh is pending', async () => {
  let releaseList
  const listGate = new Promise(resolve => { releaseList = resolve })
  const events = []
  const pluginEvents = {
    publish(frame) { events.push(['publish', frame]) },
    publishGraph() { events.push(['graph', this === pluginEvents]) },
  }
  const pluginManager = {
    async listBundles() { await listGate; return [{ name: '@acme/host', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' }] },
    async listVersions() { return { status: 'listed', installed: '1.0.0', registry: 'https://registry.example/', versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: [] }] } },
    async updateBundle(_name, to) { return { from: '1.0.0', to, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: `@acme/host@${to}` } } },
  }
  const { routes } = setup(pluginManager, () => {}, undefined, { pluginEvents })
  const start = routes.find(route => route.path === ROUTE_START)
  await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal((await start.fetch(jsonRequest('http://local/api/dsh-update/start'))).status, 409)
  pluginEvents.publishGraph()
  pluginEvents.publish({ type: 'rebuilt', id: '@acme/host', rev: 'r1' })
  assert.deepEqual(events, [])
  releaseList()
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  await waitFor(() => events.length > 0)
  assert.deepEqual(events, [['graph', true]])
  pluginEvents.publish({ type: 'rebuilt', id: '@acme/host', rev: 'r2' })
  assert.equal(events.at(-1)[0], 'publish')
})

test('keeps host publication paused for a pending Web refresh and releases it once through the matching job', async () => {
  const events = []
  const pluginEvents = {
    publish(frame) { events.push(['publish', frame]) },
    publishGraph() { events.push(['graph', this === pluginEvents]) },
  }
  const pluginManager = {
    async listBundles() { return [{ name: '@acme/web', installed: true, availability: 'profile', update: 'registry', version: '1.0.0' }] },
    async listVersions() { return { status: 'listed', installed: '1.0.0', registry: 'https://registry.example/', versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: [] }] } },
    async updateBundle(_name, to) { return { from: '1.0.0', to, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: `@acme/web@${to}` } } },
  }
  const clientModules = { clientPath(name) { return name === '@acme/web' ? '/plugins/web/client.js' : undefined } }
  const { routes } = setup(pluginManager, () => {}, clientModules, { pluginEvents })
  const start = routes.find(route => route.path === ROUTE_START)
  const refresh = routes.find(route => route.path === ROUTE_REFRESH)
  await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  await waitFor(() => globalThis[Symbol.for('@gooftoken/dsh-update/runtime')].job?.phase === 'done')
  const runtime = globalThis[Symbol.for('@gooftoken/dsh-update/runtime')]
  const job = runtime.job
  assert.deepEqual(job.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' })
  pluginEvents.publishGraph()
  assert.deepEqual(events, [])
  const blocked = await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(blocked.status, 409)
  assert.equal((await blocked.json()).code, 'ACTION_PENDING')
  const stale = await refresh.fetch(jsonRequest('http://local/api/dsh-update/refresh', { body: JSON.stringify({ jobId: 'other' }) }))
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).code, 'NOT_PENDING')
  const confirmed = await refresh.fetch(jsonRequest('http://local/api/dsh-update/refresh', { body: JSON.stringify({ jobId: job.jobId }) }))
  assert.equal(confirmed.status, 200)
  const answer = await confirmed.json()
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.job.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'refreshed' })
  assert.deepEqual(events, [['graph', true]])
  assert.deepEqual(runtime.job, answer.job)
  assert.equal((await refresh.fetch(jsonRequest('http://local/api/dsh-update/refresh', { body: JSON.stringify({ jobId: job.jobId }) }))).status, 409)
  const next = await start.fetch(jsonRequest('http://local/api/dsh-update/start'))
  assert.equal(next.status, 200)
  await waitFor(() => runtime.job?.phase === 'done')
})

test('confirmRefresh validates the pending job without releasing host updates on mismatch', () => {
  const events = []
  const gate = { release() { events.push('release') } }
  const pending = { jobId: 'job-1', phase: 'done', restart: { needed: false, outcome: 'hot-reloaded' }, uiRefresh: { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' } }
  const runtime = { bootId: 'boot-1', job: pending, updateGate: gate }
  assert.equal(confirmRefresh(runtime, 'other').code, 'NOT_PENDING')
  assert.deepEqual(events, [])
  const answer = confirmRefresh(runtime, 'job-1')
  assert.equal(answer.ok, true)
  assert.equal(answer.job.uiRefresh.outcome, 'refreshed')
  assert.deepEqual(events, ['release'])
})
