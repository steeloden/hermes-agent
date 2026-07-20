'use strict'

function parseHermesDeepLink(url, protocol = 'hermes') {
  if (!url || typeof url !== 'string') {
    return {
      ok: false,
      reason: 'invalid_input'
    }
  }

  let parsed
  let name

  try {
    parsed = new URL(url)

    if (parsed.protocol !== `${protocol}:`) {
      return {
        ok: false,
        reason: 'unexpected_protocol'
      }
    }

    name = decodeURIComponent(
      (parsed.pathname || '').replace(/^\//, '')
    )
  } catch {
    return {
      ok: false,
      reason: 'malformed_url'
    }
  }

  const kind = parsed.hostname || ''
  const params = {}
  const seenParams = new Set()
  let duplicateParam = null

  parsed.searchParams.forEach((value, key) => {
    if (seenParams.has(key) && duplicateParam === null) {
      duplicateParam = key
    }

    seenParams.add(key)
    params[key] = value
  })

  // Workspace activation is an externally acknowledged contract. Duplicate
  // query keys are ambiguous and must fail closed before the renderer loses
  // multiplicity by receiving a plain params object.
  //
  // Preserve historical Blueprint semantics: duplicate Blueprint slot keys
  // continue using URLSearchParams iteration order, where the final value wins.
  if (
    kind === 'workspace' &&
    name === 'open' &&
    duplicateParam !== null
  ) {
    return {
      ok: false,
      reason: 'duplicate_query_parameter',
      duplicateParam
    }
  }

  return {
    ok: true,
    payload: {
      kind,
      name,
      params
    }
  }
}

function createDeepLinkPendingQueue() {
  const pending = []

  return {
    push(payload) {
      pending.push(payload)
    },

    drain() {
      return pending.splice(0, pending.length)
    },

    get size() {
      return pending.length
    }
  }
}

module.exports = {
  createDeepLinkPendingQueue,
  parseHermesDeepLink
}
