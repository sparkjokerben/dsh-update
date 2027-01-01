import { randomUUID } from 'node:crypto'
import { cleanDetail, executeBatchUpdate, hasPendingActions, initialSnapshot, isActiveJob } from './batch.js'
import { createClientUpdateGate } from './client-updates.js'
import { createRestartController } from './restart.js'

export const name = 'dsh-update'
export const inject = ['pluginManager']

export const ROUTE_START = '/api/dsh-update/start'
export const ROUTE_STATUS = '/api/dsh-update/status'
export const ROUTE_RESTART = '/api/dsh-update/restart'
export const ROUTE_REFRESH = '/api/dsh-update/refresh'
const RUNTIME_KEY = Symbol.for('@gooftoken/dsh-update/runtime')

function runtimeOf() {
  let runtime = globalThis[RUNTIME_KEY]
  if (runtime === undefined || runtime === null || typeof runtime.bootId !== 'string') {
    runtime = { bootId: randomUUID(), job: null }
    Object.defineProperty(globalThis, RUNTIME_KEY, { value: runtime, configurable: true, writable: true })
  }
  return runtime
}

export function idleJob() {
  return {
    phase: 'idle', jobId: null, startedAt: null, finishedAt: null,
    total: 0, completed: 0, current: null, items: [],
    restart: { needed: false, requiredBy: [], outcome: 'none' },
    uiRefresh: { needed: false, requiredBy: [], outcome: 'none' },
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  })
}

function refreshPending(job) {
  return job?.phase === 'done' && job.uiRefresh?.needed === true && job.uiRefresh.outcome === 'pending'
}

function releaseClientUpdates(runtime, job) {
  if (refreshPending(job)) return
  runtime.updateGate?.release()
}

export function startJob(runtime, pluginManager, isWebClient, hmr) {
  if (isActiveJob(runtime.job)) return { ok: false, code: 'BUSY', job: runtime.job }
  if (hasPendingActions(runtime.job)) return { ok: false, code: 'ACTION_PENDING', job: runtime.job }
  runtime.updateGate?.pause()
  const jobId = randomUUID()
  runtime.job = initialSnapshot(jobId)
  const task = executeBatchUpdate({
    pluginManager, jobId, isWebClient, hmr,
    onChange: (snapshot) => { runtime.job = snapshot },
  })
  void task.then((snapshot) => {
    runtime.job = snapshot
    releaseClientUpdates(runtime, snapshot)
  }, (error) => {
    runtime.job = {
      ...(runtime.job ?? idleJob()), phase: 'done', current: null, finishedAt: new Date().toISOString(),
      error: { code: 'internal', detail: error instanceof Error ? error.message : String(error) },
    }
    releaseClientUpdates(runtime, runtime.job)
  })
  return { ok: true, job: runtime.job }
}

export function confirmRefresh(runtime, jobId) {
  const job = runtime.job
  if (job === null || typeof job !== 'object' || job.jobId !== jobId || !refreshPending(job)) {
    return { ok: false, code: 'NOT_PENDING', message: 'no confirmed Web UI refresh is pending', bootId: runtime.bootId, job: job ?? idleJob() }
  }
  const next = { ...job, uiRefresh: { ...job.uiRefresh, needed: true, outcome: 'refreshed' } }
  runtime.job = next
  runtime.updateGate?.release()
  return { ok: true, bootId: runtime.bootId, job: next }
}

export async function confirmRestart(runtime, restart, jobId) {
  const job = runtime.job
  if (job === null || typeof job !== 'object' || job.jobId !== jobId || job.phase !== 'done'
    || job.restart?.needed !== true || job.restart?.outcome !== 'pending') {
    return { ok: false, code: 'NOT_PENDING', message: 'no confirmed restart is pending', bootId: runtime.bootId, job: job ?? idleJob() }
  }
  const requiredBy = Array.isArray(job.restart.requiredBy) ? job.restart.requiredBy : []
  const restarting = {
    ...job, phase: 'restarting', current: null,
    restart: { ...job.restart, needed: true, requiredBy, outcome: 'restarting' },
  }
  runtime.job = restarting
  let outcome
  try {
    outcome = await restart?.restart?.()
  } catch (error) {
    const detail = cleanDetail(error instanceof Error ? error.message : String(error))
    outcome = { scheduled: false, outcome: 'manual', reason: 'restart-error', ...(detail !== undefined ? { detail } : {}) }
  }
  if (outcome?.scheduled === true) {
    const detail = cleanDetail(outcome.detail)
    const next = {
      ...restarting,
      restart: {
        needed: true, requiredBy, outcome: 'restart-scheduled',
        ...(typeof outcome.relaunch === 'string' ? { relaunch: outcome.relaunch } : {}),
        ...(detail !== undefined ? { detail } : {}),
      },
    }
    runtime.job = next
    return { ok: true, bootId: runtime.bootId, job: next }
  }
  const detail = cleanDetail(outcome?.detail)
  const next = {
    ...job, phase: 'done', current: null,
    restart: {
      needed: true, requiredBy, outcome: 'manual',
      reason: typeof outcome?.reason === 'string' ? outcome.reason : 'unavailable',
      ...(detail !== undefined ? { detail } : {}),
    },
  }
  runtime.job = next
  return { ok: true, bootId: runtime.bootId, job: next }
}

function errorResponse(error) {
  return jsonResponse({ ok: false, code: 'internal', message: error instanceof Error ? error.message : String(error) }, 500)
}

async function readJsonObject(request) {
  if (!String(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return { error: jsonResponse({ ok: false, code: 'INVALID_REQUEST', message: 'content-type must be application/json' }, 415) }
  }
  try {
    const body = await request.json()
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) return { body }
  } catch { /* reported as invalid below */ }
  return { error: jsonResponse({ ok: false, code: 'INVALID_REQUEST', message: 'request body must be a JSON object' }, 400) }
}

export function apply(ctx) {
  const pluginManager = typeof ctx.get === 'function' ? ctx.get('pluginManager') : ctx.pluginManager
  if (pluginManager === undefined || pluginManager === null) throw new Error('dsh-update: pluginManager service is unavailable')
  const runtime = runtimeOf()
  const gate = createClientUpdateGate(ctx)
  if (runtime.updateGate?.target === undefined || runtime.updateGate.target !== gate.target) runtime.updateGate = gate
  if (isActiveJob(runtime.job) || refreshPending(runtime.job)) runtime.updateGate.pause()
  const hmr = typeof ctx.get === 'function' ? ctx.get('hmr') : undefined
  const restart = createRestartController({
    appExit: typeof ctx.get === 'function' ? ctx.get('appExit') : ctx.appExit,
    env: process.env,
  })
  const isWebClient = (packageName) => {
    const clientModules = typeof ctx.get === 'function' ? ctx.get('clientModules') : undefined
    return typeof clientModules?.clientPath === 'function' && clientModules.clientPath(packageName) !== undefined
  }

  const register = (scope, connection) => {
    if (connection?.fetch?.register === undefined) return
    scope.effect(() => connection.fetch.register({
      path: ROUTE_START,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const parsed = await readJsonObject(request)
        if (parsed.error) return parsed.error
        try {
          const started = startJob(runtime, pluginManager, isWebClient, hmr)
          if (!started.ok) {
            const message = started.code === 'ACTION_PENDING' ? 'confirm pending refresh or restart first' : 'an update batch is already running'
            return jsonResponse({ ok: false, code: started.code, message, bootId: runtime.bootId, job: started.job }, 409)
          }
          return jsonResponse({ ok: true, bootId: runtime.bootId, job: started.job })
        } catch (error) {
          return errorResponse(error)
        }
      },
    }), 'dsh-update: start route')

    scope.effect(() => connection.fetch.register({
      path: ROUTE_STATUS,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          return jsonResponse({ ok: true, bootId: runtime.bootId, job: runtime.job ?? idleJob() })
        } catch (error) {
          return errorResponse(error)
        }
      },
    }), 'dsh-update: status route')

    scope.effect(() => connection.fetch.register({
      path: ROUTE_RESTART,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const parsed = await readJsonObject(request)
        if (parsed.error) return parsed.error
        const { jobId } = parsed.body
        if (typeof jobId !== 'string' || jobId === '') {
          return jsonResponse({ ok: false, code: 'INVALID_REQUEST', message: 'jobId must be a non-empty string' }, 400)
        }
        try {
          const confirmed = await confirmRestart(runtime, restart, jobId)
          if (!confirmed.ok) return jsonResponse(confirmed, 409)
          return jsonResponse(confirmed)
        } catch (error) {
          return errorResponse(error)
        }
      },
    }), 'dsh-update: restart route')

    scope.effect(() => connection.fetch.register({
      path: ROUTE_REFRESH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const parsed = await readJsonObject(request)
        if (parsed.error) return parsed.error
        const { jobId } = parsed.body
        if (typeof jobId !== 'string' || jobId === '') {
          return jsonResponse({ ok: false, code: 'INVALID_REQUEST', message: 'jobId must be a non-empty string' }, 400)
        }
        try {
          const confirmed = confirmRefresh(runtime, jobId)
          if (!confirmed.ok) return jsonResponse(confirmed, 409)
          return jsonResponse(confirmed)
        } catch (error) {
          return errorResponse(error)
        }
      },
    }), 'dsh-update: refresh route')
  }

  ctx.inject(['connection'], (scope) => {
    register(scope, typeof scope.get === 'function' ? scope.get('connection') : scope.connection)
  })
}

export const __test = { RUNTIME_KEY, runtimeOf }
