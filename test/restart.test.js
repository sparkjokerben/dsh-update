import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { RELAUNCH_ENV_KEY, RELAUNCH_HELPER_SOURCE, createRestartController, detectRestartEnvironment } from '../src/restart.js'

test('classifies desktop, supervised, and standalone launches', () => {
  assert.equal(detectRestartEnvironment({ env: { DSH_PROFILE: 'web' }, versions: {}, pid: 100 }), 'standalone')
  assert.equal(detectRestartEnvironment({ env: { DSH_PROFILE: 'desktop' }, versions: {}, pid: 100 }), 'desktop')
  assert.equal(detectRestartEnvironment({ env: {}, versions: { electron: '30.0.0' }, pid: 100 }), 'desktop')
  assert.equal(detectRestartEnvironment({ env: { INVOCATION_ID: 'unit' }, versions: {}, pid: 100 }), 'supervisor')
  assert.equal(detectRestartEnvironment({ env: {}, versions: {}, pid: 1 }), 'supervisor')
  assert.equal(detectRestartEnvironment({ env: { PM2_HOME: '/tmp/pm2' }, versions: {}, pid: 100 }), 'supervisor')
})

test('refuses manual-only environments without spawning or exiting', async () => {
  let spawned = 0
  let exits = 0
  const options = {
    env: {}, versions: {}, pid: 100, argv: ['node', '/app/bin.js'], execPath: '/node', execArgv: [], cwd: '/app',
    spawn: () => { spawned++ }, scheduleExit: () => { exits++ },
  }
  assert.deepEqual(await createRestartController(options).restart(), { scheduled: false, outcome: 'manual', reason: 'no-exit-hook' })
  assert.deepEqual(await createRestartController({ ...options, argv: ['node'], appExit: () => {} }).restart(), { scheduled: false, outcome: 'manual', reason: 'no-entrypoint' })
  assert.deepEqual(await createRestartController({ ...options, appExit: () => {}, env: { DSH_PROFILE: 'desktop' } }).restart(), { scheduled: false, outcome: 'manual', reason: 'desktop' })
  assert.deepEqual([spawned, exits], [0, 0])
})

test('supervised launches request a graceful exit and leave relaunching to the supervisor', async () => {
  let spawned = 0
  const exits = []
  const controller = createRestartController({
    env: { INVOCATION_ID: 'unit' }, versions: {}, pid: 100, argv: ['node', '/app/bin.js'],
    appExit: code => exits.push(code), spawn: () => { spawned++ }, scheduleExit: code => exits.push(code),
  })
  assert.deepEqual(await controller.restart(), { scheduled: true, outcome: 'restart-scheduled', relaunch: 'supervisor' })
  assert.deepEqual([spawned, exits], [0, [0]])
})

test('spawns a detached helper and schedules the old process to exit', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-update-unit-'))
  try {
    let invocation
    let unrefs = 0
    const exits = []
    const controller = createRestartController({
      env: { DSH_HOME: home, DSH_PROFILE: 'web' }, versions: {}, pid: 4321,
      execPath: '/node/bin/node', execArgv: ['--import', 'loader'], argv: ['/node/bin/node', '/dsh/bin.js', '--profile', 'web', '--port', '9191'], cwd: '/work',
      appExit: () => {}, scheduleExit: code => exits.push(code),
      spawn: (command, args, options) => { invocation = { command, args, options }; return { unref() { unrefs++ } } },
    })
    assert.deepEqual(await controller.restart(), { scheduled: true, outcome: 'restart-scheduled', relaunch: 'spawned' })
    assert.equal(invocation.command, '/node/bin/node')
    assert.deepEqual(invocation.args, ['-e', RELAUNCH_HELPER_SOURCE])
    assert.equal(invocation.options.detached, true)
    assert.equal(invocation.options.cwd, '/work')
    assert.equal(invocation.options.windowsHide, true)
    assert.equal(invocation.options.stdio[0], 'ignore')
    assert.equal(typeof invocation.options.stdio[1], 'number')
    const payload = JSON.parse(invocation.options.env[RELAUNCH_ENV_KEY])
    assert.deepEqual(payload, { pid: 4321, execPath: '/node/bin/node', execArgv: ['--import', 'loader'], argv: ['/node/bin/node', '/dsh/bin.js', '--profile', 'web', '--port', '9191'], cwd: '/work' })
    assert.equal(invocation.options.env.DSH_HOME, home)
    assert.deepEqual([unrefs, exits], [1, [0]])
    assert.ok(existsSync(join(home, 'logs', 'dsh-update-restart.log')))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('spawn failure leaves the host running and returns a manual outcome', async () => {
  let exits = 0
  const controller = createRestartController({
    env: {}, versions: {}, pid: 100, argv: ['node', '/app/bin.js'], execPath: '/node', execArgv: [], cwd: '/app',
    logPath: '/definitely/not/writable/dsh-update.log',
    appExit: () => {}, scheduleExit: () => { exits++ },
    spawn: () => { throw new Error('spawn EACCES') },
  })
  const result = await controller.restart()
  assert.deepEqual([result.scheduled, result.outcome, result.reason, result.detail, exits], [false, 'manual', 'spawn-failed', 'spawn EACCES', 0])
})

test('real detached helper waits for the old process and launches the same command once', { timeout: 15000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-update-relaunch-'))
  const state = join(dir, 'launches.log')
  const exits = join(dir, 'exits.log')
  const log = join(dir, 'restart.log')
  const script = join(dir, 'parent.mjs')
  const restartUrl = pathToFileURL(new URL('../src/restart.js', import.meta.url).pathname).href
  writeFileSync(script, [
    "import { appendFileSync, existsSync, writeFileSync } from 'node:fs'",
    `import { createRestartController } from ${JSON.stringify(restartUrl)}`,
    `const state = ${JSON.stringify(state)}`,
    `const exitLog = ${JSON.stringify(exits)}`,
    "if (existsSync(state)) { appendFileSync(state, 'second ' + process.pid + ' ' + Date.now() + '\\n'); process.exit(0) }",
    "writeFileSync(state, 'first ' + process.pid + ' ' + Date.now() + '\\n')",
    "const env = { ...process.env }",
    "for (const name of ['INVOCATION_ID','JOURNAL_STREAM','PM2_HOME','pm_id','KUBERNETES_SERVICE_HOST','FLY_APP_NAME','DYNO']) delete env[name]",
    `const controller = createRestartController({ appExit: code => { appendFileSync(exitLog, 'exit ' + process.pid + ' ' + Date.now() + '\\n'); setTimeout(() => process.exit(code), 30) }, env, logPath: ${JSON.stringify(log)} })`,
    "const result = await controller.restart()",
    "if (!result.scheduled) process.exit(2)",
  ].join('\n'))
  try {
    const parent = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let parentOutput = ''
    parent.stdout.on('data', chunk => { parentOutput += chunk })
    parent.stderr.on('data', chunk => { parentOutput += chunk })
    const parentExit = await new Promise((resolve, reject) => { parent.once('error', reject); parent.once('close', resolve) })
    assert.equal(parentExit, 0, parentOutput || readFileSync(script, 'utf8'))
    const deadline = Date.now() + 10000
    while ((!existsSync(state) || readFileSync(state, 'utf8').trim().split('\n').length < 2) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    const launches = readFileSync(state, 'utf8').trim().split('\n').map(line => line.split(' '))
    const exitLines = readFileSync(exits, 'utf8').trim().split('\n').map(line => line.split(' '))
    assert.equal(launches.length, 2, readFileSync(log, 'utf8'))
    assert.notEqual(launches[0][1], launches[1][1])
    assert.ok(Number(launches[1][2]) >= Number(exitLines[0][2]))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
