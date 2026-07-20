'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const {
  createDeepLinkPendingQueue,
  parseHermesDeepLink
} = require('./deep-link-routing.cjs')

test('parses a valid versioned workspace activation URI', () => {
  const result = parseHermesDeepLink(
    'hermes://workspace/open?v=1&path=C%3A%5CProject%20Alpha&request_id=req-123'
  )

  assert.equal(result.ok, true)
  assert.deepEqual(result.payload, {
    kind: 'workspace',
    name: 'open',
    params: {
      v: '1',
      path: 'C:\\Project Alpha',
      request_id: 'req-123'
    }
  })
})

test('malformed pathname percent encoding fails closed without throwing', () => {
  assert.doesNotThrow(() => {
    const result = parseHermesDeepLink(
      'hermes://workspace/%E0%A4%A?v=1&path=C%3A%5CProject&request_id=req-123'
    )

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'malformed_url')
  })
})

test('unexpected protocol fails closed', () => {
  const result = parseHermesDeepLink(
    'https://workspace/open?v=1&path=C%3A%5CProject&request_id=req-123'
  )

  assert.equal(result.ok, false)
  assert.equal(result.reason, 'unexpected_protocol')
})

test('workspace activation rejects duplicate version parameter', () => {
  const result = parseHermesDeepLink(
    'hermes://workspace/open?v=1&v=2&path=C%3A%5CProject&request_id=req-123'
  )

  assert.equal(result.ok, false)
  assert.equal(result.reason, 'duplicate_query_parameter')
  assert.equal(result.duplicateParam, 'v')
})

test('workspace activation rejects duplicate path parameter', () => {
  const result = parseHermesDeepLink(
    'hermes://workspace/open?v=1&path=C%3A%5CProjectA&path=C%3A%5CProjectB&request_id=req-123'
  )

  assert.equal(result.ok, false)
  assert.equal(result.reason, 'duplicate_query_parameter')
  assert.equal(result.duplicateParam, 'path')
})

test('workspace activation rejects duplicate request_id parameter', () => {
  const result = parseHermesDeepLink(
    'hermes://workspace/open?v=1&path=C%3A%5CProject&request_id=req-123&request_id=req-456'
  )

  assert.equal(result.ok, false)
  assert.equal(result.reason, 'duplicate_query_parameter')
  assert.equal(result.duplicateParam, 'request_id')
})

test('workspace activation rejects duplicate unknown parameter before renderer collapse', () => {
  const result = parseHermesDeepLink(
    'hermes://workspace/open?v=1&path=C%3A%5CProject&request_id=req-123&extra=a&extra=b'
  )

  assert.equal(result.ok, false)
  assert.equal(result.reason, 'duplicate_query_parameter')
  assert.equal(result.duplicateParam, 'extra')
})

test('blueprint duplicate parameters preserve historical last-value behavior', () => {
  const result = parseHermesDeepLink(
    'hermes://blueprint/morning-brief?time=08%3A00&time=09%3A00'
  )

  assert.equal(result.ok, true)
  assert.deepEqual(result.payload, {
    kind: 'blueprint',
    name: 'morning-brief',
    params: {
      time: '09:00'
    }
  })
})

test('pending deep links drain in FIFO arrival order', () => {
  const queue = createDeepLinkPendingQueue()

  queue.push({ kind: 'workspace', name: 'open', params: { request_id: 'A' } })
  queue.push({ kind: 'workspace', name: 'open', params: { request_id: 'B' } })
  queue.push({ kind: 'workspace', name: 'open', params: { request_id: 'C' } })

  assert.equal(queue.size, 3)

  const drained = queue.drain()

  assert.deepEqual(
    drained.map(payload => payload.params.request_id),
    ['A', 'B', 'C']
  )

  assert.equal(queue.size, 0)
})

test('a second drain is empty and new arrivals remain usable', () => {
  const queue = createDeepLinkPendingQueue()

  queue.push({ kind: 'workspace', name: 'open', params: { request_id: 'A' } })

  assert.equal(queue.drain().length, 1)
  assert.deepEqual(queue.drain(), [])

  queue.push({ kind: 'workspace', name: 'open', params: { request_id: 'B' } })

  assert.deepEqual(
    queue.drain().map(payload => payload.params.request_id),
    ['B']
  )
})
