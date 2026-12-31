/** Ordered, non-transactional updates for every eligible profile bundle. */
import { randomUUID } from 'node:crypto'

export const SELF_PACKAGE = '@gooftoken/dsh-update'

const DIAGNOSTIC_LIMIT = 500
const ACTIVE = new Set(['checking', 'updating', 'restarting'])

/** Whether a job snapshot belongs to a batch that has not settled. */
export function isActiveJob(job) {
  return job !== null && typeof job === 'object' && ACTIVE.has(job.phase)
}

/** Whether a finished batch still waits for a manual refresh or restart. */
export function hasPendingActions(job) {
  if (job === null || typeof job !== 'object' || job.phase !== 'done') return false
  return (job.uiRefresh?.needed === true && job.uiRefresh.outcome === 'pending')
    || (job.restart?.needed === true && job.restart.outcome === 'pending')
}

/** Trim raw package-manager output to a bounded, single-line UI detail. */
export function cleanDetail(value) {
  if (typeof value !== 'string') return undefined
  const text = value.replaceAll(String.fromCharCode(0), '').replace(/\s+/g, ' ').trim()
  if (text === '') return undefined
  return text.length > DIAGNOSTIC_LIMIT ? `${text.slice(0, DIAGNOSTIC_LIMIT - 1)}…` : text
}

function exceptionDetail(error) {
  if (error instanceof Error) return cleanDetail(error.message)
  return cleanDetail(String(error))
}

function managementDetail(error) {
  if (error === null || typeof error !== 'object') return undefined
  const diagnostic = cleanDetail(error.diagnostic)
  const code = typeof error.code === 'string' ? error.code : undefined
  if (diagnostic !== undefined && code !== undefined) return cleanDetail(`${code}: ${diagnostic}`)
  return diagnostic ?? code
}

/**
 * Pick the newest installable stable release, matching the Plugins page's own
 * update candidate: still a bundle, accepted by this DSH, and not deprecated.
 */
export function pickLatestVersion(list) {
  if (list === null || typeof list !== 'object' || list.status !== 'listed' || !Array.isArray(list.versions)) return undefined
  return list.versions.find(version => version !== null && typeof version === 'object'
    && typeof version.version === 'string' && version.version !== ''
    && version.bundle === true && version.incompatible === undefined
    && version.deprecated === undefined && !version.prerelease)
}

function skipped(bundle) {
  let reason = 'not-registry'
  if (bundle.availability === 'missing') reason = 'missing'
  else if (bundle.update === 'git') reason = 'git'
  else if (typeof bundle.source === 'string' && (/^(?:link:|file:)/.test(bundle.source) || /^(?:\/|[A-Za-z]:[\\/]|\\)/.test(bundle.source))) reason = 'local'
  else if (bundle.availability === 'installation' || bundle.official === true) reason = 'bundled'
  return { name: bundle.name, ...(typeof bundle.version === 'string' ? { version: bundle.version } : {}), status: 'skipped', reason }
}

function failedChange(result) {
  return result === null || typeof result !== 'object' || result.application === 'failed' || result.application === 'cancelled'
}

/**
 * Translate one `updateBundle` answer into a concise item. Only a completed
 * installation that did not fail or cancel counts as updated.
 */
export function classifyUpdate(name, from, to, answer, { webClient = false } = {}) {
  const result = answer?.result
  const restore = answer?.restore
  const base = { name, from: typeof answer?.from === 'string' ? answer.from : from, to: typeof answer?.to === 'string' ? answer.to : to }
  const restored = restore?.application === 'restart-required' ? { restartRequired: true, ...(restore.restartReason ? { restartReason: restore.restartReason } : {}) } : {}
  if (answer?.step === 'install' && !failedChange(result)) {
    return {
      ...base,
      status: 'updated',
      application: result.application,
      ...(webClient === true ? { webClient: true } : {}),
      ...(typeof result.restartReason === 'string' ? { restartReason: result.restartReason } : {}),
      ...restored,
    }
  }
  const pending = Array.isArray(result?.pendingBuilds) ? result.pendingBuilds.filter(item => typeof item === 'string' && item !== '') : []
  let code = 'update-failed'
  let detail = managementDetail(result?.error)
  if (pending.length > 0) {
    code = 'pending-builds'
  } else if (answer?.step === 'check') {
    code = 'update-check-failed'
  } else if (answer?.step === 'remove') {
    code = 'remove-failed'
  } else if (answer?.step === 'install') {
    if (restore === undefined) {
      code = 'install-failed'
    } else if (failedChange(restore)) {
      code = 'restore-failed'
      const restoreDetail = managementDetail(restore?.error) ?? restore?.application ?? 'unknown'
      detail = cleanDetail(`${detail ?? 'target installation failed'}; restore failed: ${restoreDetail}`)
    } else {
      code = 'install-failed-restored'
    }
  }
  return {
    ...base,
    status: 'failed',
    code,
    ...(detail !== undefined ? { detail } : {}),
    ...(pending.length > 0 ? { pendingBuilds: pending } : {}),
    ...restored,
  }
}

/** Start a fresh snapshot for one batch. */
export function initialSnapshot(jobId = randomUUID(), startedAt = new Date().toISOString()) {
  return {
    phase: 'checking',
    jobId,
    startedAt,
    finishedAt: null,
    total: 0,
    completed: 0,
    current: null,
    items: [],
    restart: { needed: false, requiredBy: [], outcome: 'none' },
    uiRefresh: { needed: false, requiredBy: [], outcome: 'none' },
  }
}

/**
 * Run one batch sequentially and stop after installation. Web UI refreshes and
 * process restarts remain pending until the user confirms each action.
 * The plugin is updated last so a self-update hands the runtime snapshot to the
 * reloaded plugin instance.
 */
export async function executeBatchUpdate({ pluginManager, isWebClient, onChange, now = () => new Date().toISOString(), jobId }) {
  let state = initialSnapshot(jobId, now())
  const activeWebClient = (name) => {
    try { return isWebClient?.(name) === true } catch { return false }
  }
  const publish = (patch = {}) => {
    state = { ...state, ...patch }
    onChange?.(state)
    return state
  }
  publish()

  let bundles
  try {
    bundles = await pluginManager.listBundles({})
  } catch (error) {
    const detail = exceptionDetail(error)
    return publish({
      phase: 'done', finishedAt: now(), current: null,
      error: { code: 'list-failed', ...(detail !== undefined ? { detail } : {}) },
    })
  }

  const installed = Array.isArray(bundles)
    ? bundles.filter(bundle => bundle !== null && typeof bundle === 'object' && typeof bundle.name === 'string' && bundle.installed === true)
    : []
  const items = []
  const targets = []
  for (const bundle of installed) {
    if (bundle.availability === 'profile' && bundle.update === 'registry') targets.push(bundle)
    else items.push(skipped(bundle))
  }
  const ordered = [...targets.filter(bundle => bundle.name !== SELF_PACKAGE), ...targets.filter(bundle => bundle.name === SELF_PACKAGE)]
  if (ordered.length === 0) {
    return publish({ phase: 'done', finishedAt: now(), total: 0, items: [...items] })
  }
  publish({ phase: 'updating', total: ordered.length, completed: 0, items: [...items] })

  for (const bundle of ordered) {
    const name = bundle.name
    const installedVersion = typeof bundle.version === 'string' ? bundle.version : undefined
    publish({ current: { name, action: 'checking' } })

    let list
    try {
      list = await pluginManager.listVersions(name, {})
    } catch (error) {
      const detail = exceptionDetail(error)
      items.push({ name, ...(installedVersion !== undefined ? { version: installedVersion } : {}), status: 'failed', code: 'version-check-failed', ...(detail !== undefined ? { detail } : {}) })
      publish({ items: [...items], completed: state.completed + 1, current: null })
      continue
    }
    if (list?.status !== 'listed') {
      const detail = cleanDetail(list?.reason) ?? (typeof list?.problem === 'string' ? list.problem : undefined)
      items.push({ name, ...(installedVersion !== undefined ? { version: installedVersion } : {}), status: 'failed', code: 'version-check-refused', ...(detail !== undefined ? { detail } : {}) })
      publish({ items: [...items], completed: state.completed + 1, current: null })
      continue
    }
    const candidate = pickLatestVersion(list)
    if (candidate === undefined) {
      const upToDate = list.versions.length === 0
      items.push({
        name, version: typeof list.installed === 'string' ? list.installed : installedVersion,
        status: upToDate ? 'up-to-date' : 'skipped',
        ...(upToDate ? {} : { reason: 'no-stable-release' }),
      })
      publish({ items: [...items], completed: state.completed + 1, current: null })
      continue
    }

    const from = typeof list.installed === 'string' ? list.installed : installedVersion
    const webClientBefore = activeWebClient(name)
    publish({ current: { name, action: 'updating', ...(from !== undefined ? { from } : {}), to: candidate.version } })
    let answer
    try {
      answer = await pluginManager.updateBundle(name, candidate.version, { registry: list.registry })
    } catch (error) {
      const detail = exceptionDetail(error)
      items.push({ name, ...(from !== undefined ? { from } : {}), to: candidate.version, status: 'failed', code: 'update-failed', ...(detail !== undefined ? { detail } : {}) })
      publish({ items: [...items], completed: state.completed + 1, current: null })
      continue
    }
    const classified = classifyUpdate(name, from, candidate.version, answer, { webClient: webClientBefore })
    const entry = classified.status === 'updated' && classified.webClient !== true && activeWebClient(name)
      ? { ...classified, webClient: true }
      : classified
    items.push(entry)
    publish({ items: [...items], completed: state.completed + 1, current: null })
  }

  const restartRequiredBy = items
    .filter(item => (item.status === 'updated' && item.application === 'restart-required') || item.restartRequired === true)
    .map(item => item.name)
  const refreshRequiredBy = items
    .filter(item => item.status === 'updated' && item.application === 'applied' && item.webClient === true)
    .map(item => item.name)
  const hot = items.some(item => item.status === 'updated' && item.application === 'applied' && item.webClient !== true)
  const restartNeeded = restartRequiredBy.length > 0
  const refreshNeeded = refreshRequiredBy.length > 0
  return publish({
    phase: 'done', finishedAt: now(),
    restart: restartNeeded
      ? { needed: true, requiredBy: restartRequiredBy, outcome: 'pending' }
      : { needed: false, requiredBy: [], outcome: hot ? 'hot-reloaded' : 'none' },
    uiRefresh: refreshNeeded
      ? { needed: true, requiredBy: refreshRequiredBy, outcome: 'pending' }
      : { needed: false, requiredBy: [], outcome: 'none' },
  })
}
