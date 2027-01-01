import assert from 'node:assert/strict'
import test from 'node:test'
import { createClientUpdateGate } from '../src/client-updates.js'

test('pauses client HMR publication on the raw host service and publishes the latest graph on release', () => {
  const calls = []
  const service = {
    publish(frame) { calls.push(['publish', frame]) },
    publishGraph() { calls.push(['graph', this === service]) },
  }
  const proxy = new Proxy(service, {
    get(target, property) {
      if (property === Symbol.for('cordis.original')) return service
      return Reflect.get(target, property)
    },
  })
  const gate = createClientUpdateGate({ get(name, strict) {
    assert.deepEqual([name, strict], ['pluginEvents', false])
    return proxy
  } })
  assert.equal(gate.target, service)
  assert.equal(gate.pause(), true)
  assert.equal(gate.pause(), true)
  service.publish({ type: 'rebuilt', id: '@acme/web', rev: 'r1' })
  service.publishGraph()
  assert.deepEqual(calls, [])
  assert.equal(gate.isPaused(), true)
  assert.equal(gate.release(), true)
  assert.deepEqual(calls, [['graph', true]])
  assert.equal(gate.isPaused(), false)
  service.publish({ type: 'rebuilt', id: '@acme/web', rev: 'r2' })
  assert.deepEqual(calls.at(-1), ['publish', { type: 'rebuilt', id: '@acme/web', rev: 'r2' }])
  assert.equal(gate.release(), false)
})

test('stays silent on release when a refresh will reload clients, and tolerates hosts without the stream', () => {
  const calls = []
  const service = {
    publish() { calls.push('publish') },
    publishGraph() { calls.push('graph') },
  }
  const gate = createClientUpdateGate({ get() { return service } })
  gate.pause()
  assert.equal(gate.release({ publish: false }), true)
  assert.deepEqual(calls, [])
  const unsupported = createClientUpdateGate({ get() { throw new Error('missing') } })
  assert.equal(unsupported.target, undefined)
  assert.equal(unsupported.pause(), false)
  assert.equal(unsupported.release(), false)
})
