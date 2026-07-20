const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const WORKSPACE_ACTIVATION_RECEIPT_SCHEMA_VERSION = 1
const WORKSPACE_ACTIVATION_PROTOCOL_VERSION = '1'
const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/

function requireReceiptRoot(receiptRoot) {
  const value = typeof receiptRoot === 'string' ? receiptRoot.trim() : ''

  if (!value) {
    throw new Error('Workspace activation receipt root is required.')
  }

  return path.resolve(value)
}

function requireRequestId(payload) {
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : ''

  if (!REQUEST_ID_RE.test(requestId)) {
    throw new Error('Workspace activation request_id is invalid.')
  }

  return requestId
}

function requestVersion(payload) {
  return typeof payload?.requestVersion === 'string' ? payload.requestVersion.trim() : ''
}

function canonicalizeExistingDirectory(value, options = {}) {
  const fsImpl = options.fs || fs
  const pathImpl = options.path || path
  const raw = typeof value === 'string' ? value.trim() : ''

  if (!raw) {
    throw new Error('Workspace path is required.')
  }

  if (!pathImpl.isAbsolute(raw)) {
    throw new Error('Workspace path must be absolute.')
  }

  const resolved = pathImpl.resolve(raw)
  let stat

  try {
    stat = fsImpl.statSync(resolved)
  } catch {
    throw new Error(`Workspace directory does not exist: ${resolved}`)
  }

  if (!stat.isDirectory()) {
    throw new Error(`Workspace path is not a directory: ${resolved}`)
  }

  try {
    const realpath =
      typeof fsImpl.realpathSync?.native === 'function'
        ? fsImpl.realpathSync.native(resolved)
        : fsImpl.realpathSync(resolved)

    return pathImpl.resolve(realpath)
  } catch {
    return resolved
  }
}

function normalizedWorkspace(value, platform = process.platform) {
  const normalized = path.normalize(String(value || '').trim())

  return platform === 'win32' ? normalized.toLowerCase() : normalized
}

function sameWorkspace(left, right, platform = process.platform) {
  return normalizedWorkspace(left, platform) === normalizedWorkspace(right, platform)
}

function workspaceActivationReceiptPath(receiptRoot, requestId) {
  const root = requireReceiptRoot(receiptRoot)
  const safeName = crypto.createHash('sha256').update(requestId, 'utf8').digest('hex')

  return path.join(root, `${safeName}.json`)
}

function validateStoredWorkspaceActivationReceipt(receipt, target) {
  const malformed = () => {
    throw new Error(`Workspace activation receipt is malformed: ${target}`)
  }

  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    malformed()
  }

  if (receipt.schema_version !== WORKSPACE_ACTIVATION_RECEIPT_SCHEMA_VERSION) {
    malformed()
  }

  if (
    typeof receipt.request_id !== 'string' ||
    !REQUEST_ID_RE.test(receipt.request_id)
  ) {
    malformed()
  }

  if (receipt.request_version !== WORKSPACE_ACTIVATION_PROTOCOL_VERSION) {
    malformed()
  }

  if (receipt.status !== 'activated' && receipt.status !== 'failed') {
    malformed()
  }

  if (typeof receipt.requested_workspace !== 'string') {
    malformed()
  }

  if (!Number.isInteger(receipt.process_id) || receipt.process_id <= 0) {
    malformed()
  }

  if (
    typeof receipt.timestamp_utc !== 'string' ||
    !receipt.timestamp_utc.trim()
  ) {
    malformed()
  }

  if (receipt.status === 'activated') {
    if (
      !receipt.requested_workspace.trim() ||
      typeof receipt.activated_workspace !== 'string' ||
      !receipt.activated_workspace.trim() ||
      !path.isAbsolute(receipt.requested_workspace) ||
      !path.isAbsolute(receipt.activated_workspace) ||
      !sameWorkspace(
        receipt.requested_workspace,
        receipt.activated_workspace
      ) ||
      receipt.error !== null
    ) {
      malformed()
    }
  } else {
    if (
      receipt.activated_workspace !== null ||
      typeof receipt.error !== 'string' ||
      !receipt.error.trim()
    ) {
      malformed()
    }
  }

  return receipt
}

function readWorkspaceActivationReceipt(receiptRoot, requestId) {
  const target = workspaceActivationReceiptPath(receiptRoot, requestId)
  let raw

  try {
    raw = fs.readFileSync(target, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }

    throw error
  }

  let parsed

  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Workspace activation receipt is malformed: ${target}`)
  }

  return validateStoredWorkspaceActivationReceipt(parsed, target)
}

function writeJsonAtomic(target, payload) {
  fs.mkdirSync(path.dirname(target), { recursive: true })

  const tmp =
    `${target}.${process.pid}.${Date.now()}.` +
    `${crypto.randomBytes(4).toString('hex')}.tmp`

  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, target)
  } finally {
    try {
      if (fs.existsSync(tmp)) {
        fs.unlinkSync(tmp)
      }
    } catch {
      // Best-effort cleanup only.
    }
  }
}

function prepareWorkspaceActivation(payload, options = {}) {
  const receiptRoot = requireReceiptRoot(options.receiptRoot)
  const processId = Number(options.processId ?? process.pid)
  const platform = options.platform || process.platform

  if (!Number.isInteger(processId) || processId <= 0) {
    throw new Error('Workspace activation process_id must be a positive integer.')
  }

  const requestId = requireRequestId(payload)
  const version = requestVersion(payload)

  if (version !== WORKSPACE_ACTIVATION_PROTOCOL_VERSION) {
    throw new Error(`Unsupported workspace activation protocol version: ${version || '<missing>'}`)
  }

  const requestedWorkspace = canonicalizeExistingDirectory(payload?.requestedWorkspace, options)
  const receiptPath = workspaceActivationReceiptPath(receiptRoot, requestId)
  const existing = readWorkspaceActivationReceipt(receiptRoot, requestId)

  if (existing) {
    const sameRequest =
      existing.request_id === requestId &&
      existing.request_version === version &&
      sameWorkspace(existing.requested_workspace, requestedWorkspace, platform)

    if (!sameRequest) {
      throw new Error(
        'Workspace activation request_id was already used for a different workspace request.'
      )
    }

    return {
      request_id: requestId,
      request_version: version,
      requested_workspace: requestedWorkspace,
      process_id: processId,
      receipt_path: receiptPath,
      idempotent_replay: true,
      existing_receipt: existing
    }
  }

  return {
    request_id: requestId,
    request_version: version,
    requested_workspace: requestedWorkspace,
    process_id: processId,
    receipt_path: receiptPath,
    idempotent_replay: false,
    existing_receipt: null
  }
}

function materialReceiptMatches(existing, next, platform) {
  return (
    existing.schema_version === next.schema_version &&
    existing.request_id === next.request_id &&
    existing.request_version === next.request_version &&
    existing.status === next.status &&
    sameWorkspace(existing.requested_workspace, next.requested_workspace, platform) &&
    (
      existing.activated_workspace === next.activated_workspace ||
      (
        existing.activated_workspace &&
        next.activated_workspace &&
        sameWorkspace(existing.activated_workspace, next.activated_workspace, platform)
      )
    ) &&
    existing.process_id === next.process_id &&
    (existing.error || null) === (next.error || null)
  )
}

function recordWorkspaceActivationReceipt(payload, options = {}) {
  const receiptRoot = requireReceiptRoot(options.receiptRoot)
  const processId = Number(options.processId ?? process.pid)
  const platform = options.platform || process.platform
  const now = typeof options.now === 'function' ? options.now : () => new Date().toISOString()

  if (!Number.isInteger(processId) || processId <= 0) {
    throw new Error('Workspace activation process_id must be a positive integer.')
  }

  const requestId = requireRequestId(payload)
  const version = requestVersion(payload)
  const status = payload?.status

  if (version !== WORKSPACE_ACTIVATION_PROTOCOL_VERSION) {
    throw new Error(`Unsupported workspace activation protocol version: ${version || '<missing>'}`)
  }

  if (status !== 'activated' && status !== 'failed') {
    throw new Error('Workspace activation status must be activated or failed.')
  }

  const requestedRaw =
    typeof payload?.requestedWorkspace === 'string'
      ? payload.requestedWorkspace.trim()
      : ''

  let requestedWorkspace = requestedRaw

  if (status === 'activated') {
    requestedWorkspace = canonicalizeExistingDirectory(requestedRaw, options)
  } else if (requestedRaw) {
    try {
      requestedWorkspace = canonicalizeExistingDirectory(requestedRaw, options)
    } catch {
      requestedWorkspace = requestedRaw
    }
  }

  let activatedWorkspace = null
  let error = null

  if (status === 'activated') {
    activatedWorkspace = canonicalizeExistingDirectory(payload?.activatedWorkspace, options)

    if (!sameWorkspace(requestedWorkspace, activatedWorkspace, platform)) {
      throw new Error(
        `Workspace activation mismatch: requested "${requestedWorkspace}" but activated "${activatedWorkspace}".`
      )
    }
  } else {
    error = typeof payload?.error === 'string' ? payload.error.trim() : ''

    if (!error) {
      throw new Error('Failed workspace activation receipt requires an error message.')
    }
  }

  const receipt = {
    schema_version: WORKSPACE_ACTIVATION_RECEIPT_SCHEMA_VERSION,
    request_id: requestId,
    request_version: version,
    status,
    requested_workspace: requestedWorkspace,
    activated_workspace: activatedWorkspace,
    process_id: processId,
    timestamp_utc: now(),
    error
  }

  const receiptPath = workspaceActivationReceiptPath(receiptRoot, requestId)
  const existing = readWorkspaceActivationReceipt(receiptRoot, requestId)

  if (existing) {
    const sameIdentity =
      existing.request_id === requestId &&
      existing.request_version === version &&
      sameWorkspace(existing.requested_workspace, requestedWorkspace, platform)

    if (!sameIdentity) {
      throw new Error(
        'Workspace activation request_id was already used for a different workspace request.'
      )
    }

    if (materialReceiptMatches(existing, receipt, platform)) {
      return {
        receipt: existing,
        receipt_path: receiptPath,
        idempotent_replay: true
      }
    }

    throw new Error(
      'Workspace activation request_id already has a completed receipt with a different result.'
    )
  }

  writeJsonAtomic(receiptPath, receipt)

  return {
    receipt,
    receipt_path: receiptPath,
    idempotent_replay: false
  }
}

module.exports = {
  WORKSPACE_ACTIVATION_PROTOCOL_VERSION,
  WORKSPACE_ACTIVATION_RECEIPT_SCHEMA_VERSION,
  canonicalizeExistingDirectory,
  prepareWorkspaceActivation,
  readWorkspaceActivationReceipt,
  recordWorkspaceActivationReceipt,
  sameWorkspace,
  workspaceActivationReceiptPath
}
