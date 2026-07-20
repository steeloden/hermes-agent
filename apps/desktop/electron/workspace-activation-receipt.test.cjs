const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  prepareWorkspaceActivation,
  readWorkspaceActivationReceipt,
  recordWorkspaceActivationReceipt,
  workspaceActivationReceiptPath
} = require('./workspace-activation-receipt.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-workspace-activation-'))
  const receiptRoot = path.join(root, 'receipts')
  const workspaceA = path.join(root, 'Project A')
  const workspaceB = path.join(root, 'Project B')

  fs.mkdirSync(workspaceA)
  fs.mkdirSync(workspaceB)

  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  return { receiptRoot, workspaceA, workspaceB }
}

test('prepare canonicalizes an existing absolute workspace', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  const result = prepareWorkspaceActivation(
    {
      requestId: 'req-prepare-1',
      requestVersion: '1',
      requestedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 1234
    }
  )

  assert.equal(result.request_id, 'req-prepare-1')
  assert.equal(result.request_version, '1')
  assert.equal(result.requested_workspace, fs.realpathSync.native(workspaceA))
  assert.equal(result.process_id, 1234)
  assert.equal(result.idempotent_replay, false)
  assert.equal(result.existing_receipt, null)
})

test('prepare rejects relative and missing workspace paths', t => {
  const { receiptRoot } = fixture(t)

  assert.throws(
    () =>
      prepareWorkspaceActivation(
        {
          requestId: 'req-relative',
          requestVersion: '1',
          requestedWorkspace: 'relative-project'
        },
        { receiptRoot }
      ),
    /must be absolute/
  )

  assert.throws(
    () =>
      prepareWorkspaceActivation(
        {
          requestId: 'req-missing',
          requestVersion: '1',
          requestedWorkspace: path.join(receiptRoot, 'does-not-exist')
        },
        { receiptRoot }
      ),
    /does not exist/
  )
})

test('records an activated receipt only when requested and activated workspaces match', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  const result = recordWorkspaceActivationReceipt(
    {
      requestId: 'req-success',
      requestVersion: '1',
      status: 'activated',
      requestedWorkspace: workspaceA,
      activatedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 4321,
      now: () => '2026-07-20T12:00:00.000Z'
    }
  )

  assert.equal(result.idempotent_replay, false)
  assert.equal(result.receipt.status, 'activated')
  assert.equal(result.receipt.process_id, 4321)
  assert.equal(result.receipt.timestamp_utc, '2026-07-20T12:00:00.000Z')
  assert.equal(
    result.receipt.requested_workspace,
    fs.realpathSync.native(workspaceA)
  )
  assert.equal(
    result.receipt.activated_workspace,
    fs.realpathSync.native(workspaceA)
  )
  assert.equal(fs.existsSync(result.receipt_path), true)
})

test('refuses to record activated when the resolved workspace differs', t => {
  const { receiptRoot, workspaceA, workspaceB } = fixture(t)

  assert.throws(
    () =>
      recordWorkspaceActivationReceipt(
        {
          requestId: 'req-mismatch',
          requestVersion: '1',
          status: 'activated',
          requestedWorkspace: workspaceA,
          activatedWorkspace: workspaceB
        },
        {
          receiptRoot,
          processId: 4321
        }
      ),
    /activation mismatch/
  )
})

test('exact receipt replay reuses the deterministic receipt record', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  const payload = {
    requestId: 'req-replay',
    requestVersion: '1',
    status: 'activated',
    requestedWorkspace: workspaceA,
    activatedWorkspace: workspaceA
  }

  const first = recordWorkspaceActivationReceipt(payload, {
    receiptRoot,
    processId: 777,
    now: () => '2026-07-20T12:00:00.000Z'
  })

  const replay = recordWorkspaceActivationReceipt(payload, {
    receiptRoot,
    processId: 777,
    now: () => '2026-07-20T13:00:00.000Z'
  })

  assert.equal(replay.idempotent_replay, true)
  assert.equal(replay.receipt_path, first.receipt_path)
  assert.equal(replay.receipt.timestamp_utc, '2026-07-20T12:00:00.000Z')
})

test('prepare preserves and returns a prior exact acknowledgement on replay', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  const recorded = recordWorkspaceActivationReceipt(
    {
      requestId: 'req-reactivate',
      requestVersion: '1',
      status: 'activated',
      requestedWorkspace: workspaceA,
      activatedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 888,
      now: () => '2026-07-20T15:00:00.000Z'
    }
  )

  assert.equal(fs.existsSync(recorded.receipt_path), true)

  const prepared = prepareWorkspaceActivation(
    {
      requestId: 'req-reactivate',
      requestVersion: '1',
      requestedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 999
    }
  )

  assert.equal(prepared.idempotent_replay, true)
  assert.deepEqual(prepared.existing_receipt, recorded.receipt)
  assert.equal(fs.existsSync(recorded.receipt_path), true)

  const reread = readWorkspaceActivationReceipt(
    receiptRoot,
    'req-reactivate'
  )

  assert.equal(reread.timestamp_utc, '2026-07-20T15:00:00.000Z')
  assert.equal(reread.process_id, 888)
})

test('conflicting reuse of request_id for another workspace fails closed', t => {
  const { receiptRoot, workspaceA, workspaceB } = fixture(t)

  recordWorkspaceActivationReceipt(
    {
      requestId: 'req-conflict',
      requestVersion: '1',
      status: 'activated',
      requestedWorkspace: workspaceA,
      activatedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 999
    }
  )

  assert.throws(
    () =>
      prepareWorkspaceActivation(
        {
          requestId: 'req-conflict',
          requestVersion: '1',
          requestedWorkspace: workspaceB
        },
        {
          receiptRoot,
          processId: 999
        }
      ),
    /different workspace request/
  )
})

test('failed activation receipts preserve an unavailable requested path and error', t => {
  const { receiptRoot } = fixture(t)
  const unavailable = path.join(receiptRoot, 'missing-project')

  const result = recordWorkspaceActivationReceipt(
    {
      requestId: 'req-failed',
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: unavailable,
      error: 'Workspace directory does not exist.'
    },
    {
      receiptRoot,
      processId: 2468,
      now: () => '2026-07-20T14:00:00.000Z'
    }
  )

  assert.equal(result.receipt.status, 'failed')
  assert.equal(result.receipt.requested_workspace, unavailable)
  assert.equal(result.receipt.activated_workspace, null)
  assert.equal(result.receipt.process_id, 2468)
  assert.equal(result.receipt.error, 'Workspace directory does not exist.')
})

test('record rejects an unsupported protocol version', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  assert.throws(
    () =>
      recordWorkspaceActivationReceipt(
        {
          requestId: 'req-version-2',
          requestVersion: '2',
          status: 'activated',
          requestedWorkspace: workspaceA,
          activatedWorkspace: workspaceA
        },
        {
          receiptRoot,
          processId: 1234
        }
      ),
    /Unsupported workspace activation protocol version/
  )
})

test('completed receipts are immutable when the same request_id reports a different result', t => {
  const { receiptRoot, workspaceA } = fixture(t)

  const first = recordWorkspaceActivationReceipt(
    {
      requestId: 'req-immutable',
      requestVersion: '1',
      status: 'activated',
      requestedWorkspace: workspaceA,
      activatedWorkspace: workspaceA
    },
    {
      receiptRoot,
      processId: 4567,
      now: () => '2026-07-20T16:00:00.000Z'
    }
  )

  assert.throws(
    () =>
      recordWorkspaceActivationReceipt(
        {
          requestId: 'req-immutable',
          requestVersion: '1',
          status: 'failed',
          requestedWorkspace: workspaceA,
          error: 'Late contradictory failure.'
        },
        {
          receiptRoot,
          processId: 4567
        }
      ),
    /completed receipt with a different result/
  )

  const reread = readWorkspaceActivationReceipt(
    receiptRoot,
    'req-immutable'
  )

  assert.deepEqual(reread, first.receipt)
})

test('malformed existing receipt fails closed instead of permitting request_id reuse', t => {
  const { receiptRoot, workspaceA } = fixture(t)
  const requestId = 'req-corrupt'
  const target = workspaceActivationReceiptPath(receiptRoot, requestId)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, '{ definitely not valid json', 'utf8')

  assert.throws(
    () =>
      prepareWorkspaceActivation(
        {
          requestId,
          requestVersion: '1',
          requestedWorkspace: workspaceA
        },
        {
          receiptRoot,
          processId: 7890
        }
      ),
    /receipt is malformed/
  )

  assert.equal(fs.readFileSync(target, 'utf8'), '{ definitely not valid json')
})

test('parseable but incomplete existing receipt fails closed before replay', t => {
  const { receiptRoot, workspaceA } = fixture(t)
  const requestId = 'req-incomplete'
  const target = workspaceActivationReceiptPath(receiptRoot, requestId)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(
    target,
    JSON.stringify(
      {
        request_id: requestId,
        request_version: '1',
        requested_workspace: workspaceA
      },
      null,
      2
    ),
    'utf8'
  )

  assert.throws(
    () =>
      prepareWorkspaceActivation(
        {
          requestId,
          requestVersion: '1',
          requestedWorkspace: workspaceA
        },
        {
          receiptRoot,
          processId: 4321
        }
      ),
    /receipt is malformed/
  )
})

test('stored receipt with unsupported schema version fails closed', t => {
  const { receiptRoot, workspaceA } = fixture(t)
  const requestId = 'req-schema-version'
  const target = workspaceActivationReceiptPath(receiptRoot, requestId)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(
    target,
    JSON.stringify(
      {
        schema_version: 999,
        request_id: requestId,
        request_version: '1',
        status: 'activated',
        requested_workspace: workspaceA,
        activated_workspace: workspaceA,
        process_id: 4321,
        timestamp_utc: '2026-07-20T17:00:00.000Z',
        error: null
      },
      null,
      2
    ),
    'utf8'
  )

  assert.throws(
    () =>
      readWorkspaceActivationReceipt(
        receiptRoot,
        requestId
      ),
    /receipt is malformed/
  )
})

test('receipt filename is deterministic and does not expose request_id as a path segment', t => {
  const { receiptRoot } = fixture(t)

  const target = workspaceActivationReceiptPath(
    receiptRoot,
    'planner-hermes-project-a-request-123'
  )

  assert.equal(path.dirname(target), path.resolve(receiptRoot))
  assert.match(path.basename(target), /^[0-9a-f]{64}\.json$/)
  assert.equal(path.basename(target).includes('planner-hermes'), false)

  assert.equal(
    readWorkspaceActivationReceipt(
      receiptRoot,
      'planner-hermes-project-a-request-123'
    ),
    null
  )
})

test('failed activation receipt can acknowledge a missing workspace path', t => {
  const { receiptRoot } = fixture(t)

  const result = recordWorkspaceActivationReceipt(
    {
      requestId: 'req-missing-workspace-path',
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: '',
      error: 'Workspace path is required.'
    },
    {
      receiptRoot,
      processId: 2468,
      now: () => '2026-07-20T20:00:00.000Z'
    }
  )

  assert.equal(result.idempotent_replay, false)
  assert.equal(result.receipt.request_id, 'req-missing-workspace-path')
  assert.equal(result.receipt.request_version, '1')
  assert.equal(result.receipt.status, 'failed')
  assert.equal(result.receipt.requested_workspace, '')
  assert.equal(result.receipt.activated_workspace, null)
  assert.equal(result.receipt.process_id, 2468)
  assert.equal(result.receipt.error, 'Workspace path is required.')
})
