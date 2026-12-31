/** Restart the ordinary Web CLI once: spawn a detached successor, then exit. */
import { spawn as spawnChild } from 'node:child_process'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const RELAUNCH_ENV_KEY = 'DSH_UPDATE_RELAUNCH'

/** Small CommonJS program run by this same Node executable after the old process exits. */
export const RELAUNCH_HELPER_SOURCE = [
  "const { spawn } = require('node:child_process')",
  "let payload",
  `try { payload = JSON.parse(process.env.${RELAUNCH_ENV_KEY} || '') } catch { process.exit(1) }`,
  `delete process.env.${RELAUNCH_ENV_KEY}`,
  "const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return Boolean(error) && error.code === 'EPERM' } }",
  'const deadline = Date.now() + 30000',
  'const launch = () => {',
  '  if (alive(payload.pid) && Date.now() < deadline) { setTimeout(launch, 100); return }',
  '  try {',
  "    const child = spawn(payload.execPath, [...payload.execArgv, ...payload.argv.slice(1)], { cwd: payload.cwd, env: process.env, detached: true, stdio: ['ignore', 1, 2], windowsHide: true })",
  "    child.on('error', error => { console.error('[dsh-update] relaunch failed:', error); process.exit(1) })",
  '    child.unref()',
  '    setTimeout(() => process.exit(0), 250)',
  "  } catch (error) { console.error('[dsh-update] relaunch failed:', error); process.exit(1) }",
  '}',
  'launch()',
].join('\n')

/** Classify who owns process supervision for the current launch. */
export function detectRestartEnvironment({ env = process.env, versions = process.versions, pid = process.pid } = {}) {
  if (Boolean(versions?.electron) || env.DSH_PROFILE === 'desktop' || env.DSH_DESKTOP === '1' || env.DSH_DESKTOP === 'true') return 'desktop'
  if (pid === 1 || env.INVOCATION_ID || env.JOURNAL_STREAM || env.PM2_HOME || env.pm_id !== undefined
    || env.KUBERNETES_SERVICE_HOST || env.FLY_APP_NAME || env.DYNO) return 'supervisor'
  return 'standalone'
}

function defaultLogPath(env) {
  const configured = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME.trim() : join(homedir(), '.dsh')
  return join(resolve(configured), 'logs', 'dsh-update-restart.log')
}

/**
 * Create the restart action used after a batch. It never throws: every refused
 * or failed relaunch returns a manual outcome the page can explain.
 */
export function createRestartController(options = {}) {
  const env = options.env ?? process.env
  const execPath = options.execPath ?? process.execPath
  const execArgv = options.execArgv ?? process.execArgv
  const argv = options.argv ?? process.argv
  const cwd = options.cwd ?? process.cwd()
  const pid = options.pid ?? process.pid
  const versions = options.versions ?? process.versions
  const spawnImpl = options.spawn ?? spawnChild
  const logPath = options.logPath ?? defaultLogPath(env)
  const appExit = options.appExit
  const scheduleExit = options.scheduleExit ?? ((code) => {
    const delay = options.exitDelayMs ?? 600
    setTimeout(() => { try { appExit(code) } catch { /* the successor helper still waits for this process to end */ } }, delay)
  })

  return {
    async restart() {
      if (typeof appExit !== 'function') return { scheduled: false, outcome: 'manual', reason: 'no-exit-hook' }
      const environment = detectRestartEnvironment({ env, versions, pid })
      if (environment === 'desktop') return { scheduled: false, outcome: 'manual', reason: 'desktop' }
      if (environment === 'supervisor') {
        scheduleExit(0)
        return { scheduled: true, outcome: 'restart-scheduled', relaunch: 'supervisor' }
      }
      if (typeof argv[1] !== 'string' || argv[1] === '') return { scheduled: false, outcome: 'manual', reason: 'no-entrypoint' }

      let logFd
      try {
        mkdirSync(dirname(logPath), { recursive: true })
        logFd = openSync(logPath, 'a', 0o600)
      } catch {
        logFd = undefined
      }
      const payload = { pid, execPath, execArgv: [...execArgv], argv: [...argv], cwd }
      const helperEnv = { ...env, [RELAUNCH_ENV_KEY]: JSON.stringify(payload) }
      try {
        const child = spawnImpl(execPath, ['-e', RELAUNCH_HELPER_SOURCE], {
          detached: true,
          cwd,
          env: helperEnv,
          stdio: logFd === undefined ? ['ignore', 'ignore', 'ignore'] : ['ignore', logFd, logFd],
          windowsHide: true,
        })
        child?.unref?.()
      } catch (error) {
        return {
          scheduled: false, outcome: 'manual', reason: 'spawn-failed',
          detail: error instanceof Error ? error.message : String(error),
        }
      } finally {
        if (logFd !== undefined) {
          try { closeSync(logFd) } catch { /* the helper owns its duplicated descriptor */ }
        }
      }
      scheduleExit(0)
      return { scheduled: true, outcome: 'restart-scheduled', relaunch: 'spawned' }
    },
  }
}
