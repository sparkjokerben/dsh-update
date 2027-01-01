import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SELF_PACKAGE, classifyUpdate, cleanDetail, executeBatchUpdate, hasPendingActions, pickLatestVersion,
} from '../src/batch.js'

const REGISTRY = 'https://registry.example/'

function bundle(name, overrides = {}) {
  return { name, installed: true, availability: 'profile', update: 'registry', version: '1.0.0', enabled: true, rows: [], overrides: [], ...overrides }
}

function listed(name, versions, installed = '1.0.0') {
  return { status: 'listed', installed, registry: REGISTRY, attempts: [], versions, omitted: 0 }
}

function version(number, overrides = {}) {
  return { version: number, tags: [], prerelease: false, bundle: true, ...overrides }
}

function applied(from, to) {
  return { from, to, step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: to } }
}

function harness({ bundles, lists = {}, updates = {} }) {
  const calls = []
  const pluginManager = {
    async listBundles(options) {
      calls.push(['listBundles', options])
      return bundles
    },
    async listVersions(name, options) {
      calls.push(['listVersions', name, options])
      const answer = lists[name]
      if (answer instanceof Error) throw answer
      return answer ?? listed(name, [])
    },
    async updateBundle(name, target, options) {
      calls.push(['updateBundle', name, target, options])
      const answer = updates[name]
      if (answer instanceof Error) throw answer
      return typeof answer === 'function' ? answer() : answer
    },
  }
  return { calls, pluginManager }
}

test('pickLatestVersion mirrors the Plugins page candidate rules', () => {
  const list = listed('@acme/demo', [
    version('3.0.0-rc.1', { prerelease: true }),
    version('2.1.0', { incompatible: { name: '@acme/demo', version: '2.1.0', runtimeVersion: '0.4.0', requirements: {} } }),
    version('2.0.0', { deprecated: 'use another package' }),
    version('1.9.0', { bundle: false }),
    version('1.8.0', { tags: ['latest'] }),
    version('1.7.0'),
  ])
  assert.equal(pickLatestVersion(list)?.version, '1.8.0')
  assert.equal(pickLatestVersion({ ...list, versions: [] }), undefined)
  assert.equal(pickLatestVersion({ status: 'refused', problem: 'network', reason: 'offline', attempts: [] }), undefined)
})

test('updates every eligible registry bundle, puts dsh-update last, and leaves restart pending', async () => {
  const { calls, pluginManager } = harness({
    bundles: [
      bundle('@acme/one'),
      bundle('@acme/git', { update: 'git' }),
      bundle('@acme/bundled', { update: undefined, availability: 'installation' }),
      bundle('@acme/missing', { availability: 'missing' }),
      bundle('@acme/two'),
      bundle(SELF_PACKAGE),
      { name: '@acme/not-installed', installed: false, availability: 'installation' },
    ],
    lists: {
      '@acme/one': listed('@acme/one', [version('1.1.0')]),
      '@acme/two': listed('@acme/two', [version('2.0.0')]),
      [SELF_PACKAGE]: listed(SELF_PACKAGE, [version('0.2.0')]),
      '@acme/git': listed('@acme/git', [version('9.0.0')]),
    },
    updates: {
      '@acme/one': applied('1.0.0', '1.1.0'),
      '@acme/two': { from: '1.0.0', to: '2.0.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr', stage: 'install', target: '@acme/two@2.0.0' } },
      [SELF_PACKAGE]: applied('0.1.0', '0.2.0'),
    },
  })
  const snapshots = []
  const order = []
  const originalUpdate = pluginManager.updateBundle.bind(pluginManager)
  pluginManager.updateBundle = async (...args) => { order.push(`update:${args[0]}`); return originalUpdate(...args) }

  const final = await executeBatchUpdate({ pluginManager, onChange: snapshot => snapshots.push(snapshot), jobId: 'job-1', now: () => '2026-01-01T00:00:00.000Z' })

  assert.deepEqual(order, ['update:@acme/one', 'update:@acme/two', `update:${SELF_PACKAGE}`])
  assert.equal(final.jobId, 'job-1')
  assert.equal(final.phase, 'done')
  assert.equal(final.total, 3)
  assert.equal(final.completed, 3)
  assert.deepEqual(final.restart, { needed: true, requiredBy: ['@acme/two'], outcome: 'pending' })
  assert.deepEqual(final.uiRefresh, { needed: false, requiredBy: [], outcome: 'none' })
  assert.deepEqual(final.items.filter(item => item.status === 'skipped').map(item => [item.name, item.reason]), [
    ['@acme/git', 'git'], ['@acme/bundled', 'bundled'], ['@acme/missing', 'missing'],
  ])
  assert.equal(final.items.find(item => item.name === '@acme/one').application, 'applied')
  assert.equal(final.items.find(item => item.name === '@acme/two').restartReason, 'no-hmr')
  assert.ok(snapshots.some(snapshot => snapshot.current?.name === '@acme/one' && snapshot.current.action === 'checking'))
  assert.ok(snapshots.some(snapshot => snapshot.current?.name === '@acme/two' && snapshot.current.action === 'updating'))
  const updateCalls = calls.filter(call => call[0] === 'updateBundle')
  assert.ok(updateCalls.every(call => call[3].registry === REGISTRY))
  assert.equal(calls.filter(call => call[0] === 'updateBundle').length, 3)
  assert.equal(calls.some(call => call[1] === '@acme/git' && call[0] === 'listVersions'), false)
})

test('hot reloads host updates, and reports an already-current profile', async () => {
  const { pluginManager } = harness({
    bundles: [bundle('@acme/one'), bundle('@acme/two')],
    lists: {
      '@acme/one': listed('@acme/one', [version('1.1.0')]),
      '@acme/two': listed('@acme/two', [version('1.2.0')]),
    },
    updates: { '@acme/one': applied('1.0.0', '1.1.0'), '@acme/two': applied('1.0.0', '1.2.0') },
  })
  const final = await executeBatchUpdate({ pluginManager })
  assert.equal(final.phase, 'done')
  assert.equal(final.restart.outcome, 'hot-reloaded')
  assert.equal(final.items.filter(item => item.status === 'updated').length, 2)

  const current = harness({ bundles: [bundle('@acme/one')], lists: { '@acme/one': listed('@acme/one', []) } })
  const none = await executeBatchUpdate({ pluginManager: current.pluginManager })
  assert.equal(none.phase, 'done')
  assert.equal(none.restart.outcome, 'none')
  assert.deepEqual(none.items, [{ name: '@acme/one', version: '1.0.0', status: 'up-to-date' }])
})

test('recognizes finished batches that still wait for either manual action', () => {
  const done = { phase: 'done' }
  assert.equal(hasPendingActions({ ...done, uiRefresh: { needed: true, outcome: 'pending' } }), true)
  assert.equal(hasPendingActions({ ...done, restart: { needed: true, outcome: 'pending' } }), true)
  assert.equal(hasPendingActions({ ...done, restart: { needed: false, outcome: 'hot-reloaded' } }), false)
  assert.equal(hasPendingActions({ ...done, restart: { needed: true, outcome: 'manual' } }), false)
  assert.equal(hasPendingActions({ ...done, uiRefresh: { needed: true, outcome: 'refreshed' } }), false)
  assert.equal(hasPendingActions({ phase: 'restarting', restart: { needed: true, outcome: 'pending' } }), false)
  assert.equal(hasPendingActions(null), false)
})

test('distinguishes fully hot-reloaded plugins from Web clients awaiting refresh', async () => {
  const { pluginManager } = harness({
    bundles: [bundle('@acme/host'), bundle('@acme/web')],
    lists: {
      '@acme/host': listed('@acme/host', [version('1.1.0')]),
      '@acme/web': listed('@acme/web', [version('2.0.0')]),
    },
    updates: { '@acme/host': applied('1.0.0', '1.1.0'), '@acme/web': applied('1.0.0', '2.0.0') },
  })
  const final = await executeBatchUpdate({ pluginManager, isWebClient: name => name === '@acme/web' })
  assert.deepEqual(final.restart, { needed: false, requiredBy: [], outcome: 'hot-reloaded' })
  assert.deepEqual(final.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' })
  assert.equal(final.items.find(item => item.name === '@acme/host').webClient, undefined)
  assert.equal(final.items.find(item => item.name === '@acme/web').webClient, true)
})

test('keeps Web UI refresh and process restart pending as separate confirmations', async () => {
  const { pluginManager } = harness({
    bundles: [bundle('@acme/web'), bundle('@acme/restart')],
    lists: {
      '@acme/web': listed('@acme/web', [version('2.0.0')]),
      '@acme/restart': listed('@acme/restart', [version('2.0.0')]),
    },
    updates: {
      '@acme/web': applied('1.0.0', '2.0.0'),
      '@acme/restart': { from: '1.0.0', to: '2.0.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'host-module', stage: 'install', target: '@acme/restart@2.0.0' } },
    },
  })
  const final = await executeBatchUpdate({
    pluginManager, isWebClient: name => name === '@acme/web',
  })
  assert.equal(final.phase, 'done')
  assert.deepEqual(final.restart, { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' })
  assert.deepEqual(final.uiRefresh, { needed: true, requiredBy: ['@acme/web'], outcome: 'pending' })
  assert.equal(final.items.find(item => item.name === '@acme/web').webClient, true)
})

test('detects a Web client added by the new release and ignores failed Web client updates', async () => {
  let active = false
  const pluginManager = {
    async listBundles() { return [bundle('@acme/gaining-client')] },
    async listVersions() { return listed('@acme/gaining-client', [version('2.0.0')]) },
    async updateBundle() { active = true; return applied('1.0.0', '2.0.0') },
  }
  const gained = await executeBatchUpdate({ pluginManager, isWebClient: () => active })
  assert.deepEqual(gained.uiRefresh, { needed: true, requiredBy: ['@acme/gaining-client'], outcome: 'pending' })
  assert.equal(gained.items[0].webClient, true)

  const broken = harness({
    bundles: [bundle('@acme/broken-web')],
    lists: { '@acme/broken-web': listed('@acme/broken-web', [version('2.0.0')]) },
    updates: { '@acme/broken-web': new Error('install failed') },
  })
  const failed = await executeBatchUpdate({ pluginManager: broken.pluginManager, isWebClient: () => true })
  assert.equal(failed.items[0].status, 'failed')
  assert.deepEqual(failed.uiRefresh, { needed: false, requiredBy: [], outcome: 'none' })
})

test('continues after failures and preserves their distinct diagnostics', async () => {
  const names = ['refused', 'throws-list', 'no-stable', 'check-step', 'remove-step', 'install-restored', 'restore-failed', 'pending', 'throws-update', 'ok']
  const bundles = names.map(name => bundle(`@acme/${name}`))
  const base = version('2.0.0')
  const lists = {
    '@acme/refused': { status: 'refused', problem: 'network', reason: 'registry offline', attempts: [] },
    '@acme/throws-list': new Error('view failed'),
    '@acme/no-stable': listed('@acme/no-stable', [version('2.0.0-rc.1', { prerelease: true }), version('2.0.0', { bundle: false })]),
    '@acme/check-step': listed('@acme/check-step', [base]),
    '@acme/remove-step': listed('@acme/remove-step', [base]),
    '@acme/install-restored': listed('@acme/install-restored', [base]),
    '@acme/restore-failed': listed('@acme/restore-failed', [base]),
    '@acme/pending': listed('@acme/pending', [base]),
    '@acme/throws-update': listed('@acme/throws-update', [base]),
    '@acme/ok': listed('@acme/ok', [base]),
  }
  const failed = (extra = {}) => ({ changed: false, application: 'failed', stage: 'install', target: 'x', error: { code: 'operation-error', diagnostic: 'pnpm failed' }, ...extra })
  const updates = {
    '@acme/check-step': { from: '1.0.0', to: '2.0.0', step: 'check', result: failed() },
    '@acme/remove-step': { from: '1.0.0', to: '2.0.0', step: 'remove', result: failed() },
    '@acme/install-restored': { from: '1.0.0', to: '2.0.0', step: 'install', result: failed(), restore: { changed: true, application: 'applied', stage: 'install', target: '@acme/install-restored@1.0.0' } },
    '@acme/restore-failed': { from: '1.0.0', to: '2.0.0', step: 'install', result: failed(), restore: { changed: false, application: 'failed', stage: 'install', target: '@acme/restore-failed@1.0.0', error: { code: 'operation-error', diagnostic: 'restore broke' } } },
    '@acme/pending': { from: '1.0.0', to: '2.0.0', step: 'install', result: failed({ pendingBuilds: ['esbuild@1.0.0', 'sharp@2.0.0'] }) },
    '@acme/throws-update': new Error('lock timeout'),
    '@acme/ok': applied('1.0.0', '2.0.0'),
  }
  const { pluginManager } = harness({ bundles, lists, updates })
  const final = await executeBatchUpdate({ pluginManager })
  const byName = Object.fromEntries(final.items.map(item => [item.name.split('/')[1], item]))
  assert.equal(final.completed, names.length)
  assert.equal(final.phase, 'done')
  assert.equal(final.restart.outcome, 'hot-reloaded')
  assert.deepEqual([byName.refused.status, byName.refused.code, byName.refused.detail], ['failed', 'version-check-refused', 'registry offline'])
  assert.deepEqual([byName['throws-list'].status, byName['throws-list'].code], ['failed', 'version-check-failed'])
  assert.deepEqual([byName['no-stable'].status, byName['no-stable'].reason], ['skipped', 'no-stable-release'])
  assert.equal(byName['check-step'].code, 'update-check-failed')
  assert.equal(byName['remove-step'].code, 'remove-failed')
  assert.equal(byName['install-restored'].code, 'install-failed-restored')
  assert.equal(byName['restore-failed'].code, 'restore-failed')
  assert.match(byName['restore-failed'].detail, /restore failed: operation-error: restore broke/)
  assert.deepEqual([byName.pending.code, byName.pending.pendingBuilds], ['pending-builds', ['esbuild@1.0.0', 'sharp@2.0.0']])
  assert.deepEqual([byName['throws-update'].status, byName['throws-update'].code, byName['throws-update'].detail], ['failed', 'update-failed', 'lock timeout'])
  assert.equal(byName.ok.status, 'updated')
  assert.equal(byName.ok.application, 'applied')
})

test('a restored old version that still needs a restart leaves restart pending', async () => {
  const { pluginManager } = harness({
    bundles: [bundle('@acme/rollback')],
    lists: { '@acme/rollback': listed('@acme/rollback', [version('2.0.0')]) },
    updates: {
      '@acme/rollback': {
        from: '1.0.0', to: '2.0.0', step: 'install',
        result: { changed: false, application: 'failed', stage: 'install', target: '@acme/rollback@2.0.0' },
        restore: { changed: true, application: 'restart-required', restartReason: 'no-hmr', stage: 'install', target: '@acme/rollback@1.0.0' },
      },
    },
  })
  const final = await executeBatchUpdate({ pluginManager })
  const item = final.items[0]
  assert.deepEqual([item.status, item.code, item.restartRequired, item.restartReason], ['failed', 'install-failed-restored', true, 'no-hmr'])
  assert.equal(final.phase, 'done')
  assert.deepEqual(final.restart, { needed: true, requiredBy: ['@acme/rollback'], outcome: 'pending' })
})

test('list failures and empty profiles settle without side effects', async () => {
  const broken = { async listBundles() { throw new Error('profile unreadable') }, async listVersions() { throw new Error('unused') }, async updateBundle() { throw new Error('unused') } }
  const failed = await executeBatchUpdate({ pluginManager: broken })
  assert.deepEqual([failed.phase, failed.error.code, failed.error.detail], ['done', 'list-failed', 'profile unreadable'])

  const { pluginManager } = harness({ bundles: [] })
  const empty = await executeBatchUpdate({ pluginManager })
  assert.deepEqual([empty.phase, empty.total, empty.items, empty.restart.outcome], ['done', 0, [], 'none'])
})

test('distinguishes local, bundled, and other non-registry sources when skipping', async () => {
  const { pluginManager } = harness({
    bundles: [
      bundle('@acme/local', { update: undefined, source: '/work/plugins/local' }),
      bundle('@acme/file', { update: undefined, source: 'file:../file-plugin' }),
      bundle('@acme/official', { update: undefined, official: true }),
      bundle('@acme/other', { update: undefined, source: 'github:acme/other' }),
    ],
  })
  const final = await executeBatchUpdate({ pluginManager })
  assert.deepEqual(final.items.map(item => [item.name, item.reason]), [
    ['@acme/local', 'local'], ['@acme/file', 'local'], ['@acme/official', 'bundled'], ['@acme/other', 'not-registry'],
  ])
})

test('classifyUpdate clips diagnostics and cleanDetail removes control characters', () => {
  const answer = {
    from: '1.0.0', to: '2.0.0', step: 'install',
    result: { changed: false, application: 'failed', stage: 'install', target: 'x', error: { code: 'operation-error', diagnostic: `x\u0000 y ${'z'.repeat(900)}` } },
  }
  const item = classifyUpdate('@acme/x', '1.0.0', '2.0.0', answer)
  assert.equal(item.code, 'install-failed')
  assert.ok(item.detail.length <= 500)
  assert.equal(item.detail.includes('\u0000'), false)
  assert.equal(cleanDetail('   '), undefined)
  assert.equal(cleanDetail(undefined), undefined)
})

test('attributes restart-required to the packages whose modules remain pending, not later updates', async () => {
  const bundles = [bundle('@acme/gun-mu'), bundle('@acme/restart')]
  const restart = { from: '1.0.0', to: '2.0.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'host-module', stage: 'install', target: '@acme/restart@2.0.0' } }
  const contaminated = { from: '1.0.0', to: '2.0.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'host-module', stage: 'install', target: '@acme/gun-mu@2.0.0' } }
  const { pluginManager } = harness({
    bundles,
    lists: { '@acme/gun-mu': listed('@acme/gun-mu', [version('2.0.0')]), '@acme/restart': listed('@acme/restart', [version('2.0.0')]) },
    updates: { '@acme/gun-mu': contaminated, '@acme/restart': restart },
  })
  let reconciliations = 0
  const hmr = {
    async runExclusive(work) { return work() },
    async reconcileProfile() {
      reconciliations++
      assert.deepEqual(await pluginManager.listBundles({}), bundles)
      return { warnings: [], pending: [{ url: 'file:///profile/node_modules/@acme/restart/src/index.js', reason: 'host-module' }] }
    },
  }
  const final = await executeBatchUpdate({ pluginManager, hmr })
  const byName = Object.fromEntries(final.items.map(item => [item.name, item]))
  assert.equal(reconciliations, 1)
  assert.deepEqual([byName['@acme/gun-mu'].application, byName['@acme/gun-mu'].restartReason], ['applied', undefined])
  assert.deepEqual([byName['@acme/restart'].application, byName['@acme/restart'].restartReason], ['restart-required', 'host-module'])
  assert.deepEqual(final.restart, { needed: true, requiredBy: ['@acme/restart'], outcome: 'pending' })
})

test('clears stale restart flags when no package module stays pending, but keeps them when proof is unavailable', async () => {
  const bundles = [bundle('@acme/gun-mu')]
  const flagged = { from: '1.0.0', to: '2.0.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'unmanaged-plugin', stage: 'install', target: '@acme/gun-mu@2.0.0' } }
  const { pluginManager } = harness({ bundles, lists: { '@acme/gun-mu': listed('@acme/gun-mu', [version('2.0.0')]) }, updates: { '@acme/gun-mu': flagged } })
  const cleared = await executeBatchUpdate({
    pluginManager,
    hmr: { async runExclusive(work) { return work() }, async reconcileProfile() { return { warnings: [], pending: [] } } },
  })
  assert.equal(cleared.items[0].application, 'applied')
  assert.equal(cleared.items[0].restartReason, undefined)
  assert.deepEqual(cleared.restart, { needed: false, requiredBy: [], outcome: 'hot-reloaded' })

  const conservative = await executeBatchUpdate({ pluginManager })
  assert.equal(conservative.items[0].application, 'restart-required')
  assert.deepEqual(conservative.restart, { needed: true, requiredBy: ['@acme/gun-mu'], outcome: 'pending' })

  const unavailable = await executeBatchUpdate({ pluginManager, hmr: { async runExclusive(work) { return work() }, async reconcileProfile() { return { warnings: [], restartReason: 'module-comparison', pending: [] } } } })
  assert.equal(unavailable.items[0].application, 'restart-required')
  assert.deepEqual(unavailable.restart.requiredBy, ['@acme/gun-mu'])

  const failed = await executeBatchUpdate({ pluginManager, hmr: { async runExclusive() { throw new Error('busy') }, async reconcileProfile() { throw new Error('unused') } } })
  assert.equal(failed.items[0].application, 'restart-required')
})
