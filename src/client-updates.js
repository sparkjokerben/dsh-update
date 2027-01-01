const ORIGINAL_SERVICE = Symbol.for('cordis.original')

function rawService(ctx, name) {
  if (typeof ctx.get !== 'function') return undefined
  try {
    const service = ctx.get(name, false)
    return service?.[ORIGINAL_SERVICE] ?? service
  } catch {
    return undefined
  }
}

export function createClientUpdateGate(ctx) {
  const target = rawService(ctx, 'pluginEvents')
  const supported = target !== null && typeof target === 'object'
    && typeof target.publish === 'function' && typeof target.publishGraph === 'function'
  let paused = false
  let original
  const discard = () => {}
  return {
    target: supported ? target : undefined,
    pause() {
      if (!supported) return false
      if (paused) return true
      original = { publish: target.publish, publishGraph: target.publishGraph }
      try {
        target.publish = discard
        target.publishGraph = discard
      } catch {
        original = undefined
        return false
      }
      paused = true
      return true
    },
    release({ publish = true } = {}) {
      if (!paused) return false
      target.publish = original.publish
      target.publishGraph = original.publishGraph
      original = undefined
      paused = false
      if (publish) target.publishGraph()
      return true
    },
    isPaused() { return paused },
  }
}
