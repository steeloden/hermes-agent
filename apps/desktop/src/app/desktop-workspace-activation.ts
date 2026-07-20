export interface WorkspaceActivationRequest {
  path: string
  requestId: string
  requestVersion: string
}

interface WorkspaceActivationPrepareResult {
  requested_workspace: string
  idempotent_replay: boolean
}

interface WorkspaceActivationBridge {
  prepare: (payload: {
    requestId: string
    requestVersion: string
    requestedWorkspace: string
  }) => Promise<WorkspaceActivationPrepareResult>
  record: (payload: {
    requestId: string
    requestVersion: string
    status: 'activated' | 'failed'
    requestedWorkspace: string
    activatedWorkspace?: string
    error?: string
  }) => Promise<unknown>
}

export type WorkspaceActivationResult =
  | 'activated'
  | 'failed'
  | 'replayed'

export function createWorkspaceActivationQueue(): (
  task: () => Promise<WorkspaceActivationResult>
) => Promise<WorkspaceActivationResult> {
  let tail: Promise<void> = Promise.resolve()

  return task => {
    const result = tail.then(task)

    // Keep the queue moving even if an unexpected caller-supplied task rejects.
    // The returned `result` still preserves that rejection for its own caller.
    tail = result.then(
      () => undefined,
      () => undefined
    )

    return result
  }
}

export interface WorkspaceActivationReadinessGate {
  setReady: (ready: boolean) => void
  waitUntilReady: () => Promise<void>
}

export function createWorkspaceActivationReadinessGate(): WorkspaceActivationReadinessGate {
  let ready = false
  let waiters: Array<() => void> = []

  return {
    setReady(nextReady) {
      ready = nextReady

      if (!ready) {
        return
      }

      const pending = waiters
      waiters = []

      for (const resolve of pending) {
        resolve()
      }
    },

    waitUntilReady() {
      if (ready) {
        return Promise.resolve()
      }

      return new Promise<void>(resolve => {
        waiters.push(resolve)
      })
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim()
  }

  const value = String(error || '').trim()

  return value || 'Workspace activation failed.'
}

async function recordFailure(
  bridge: WorkspaceActivationBridge,
  request: WorkspaceActivationRequest,
  requestedWorkspace: string,
  error: unknown
): Promise<void> {
  try {
    await bridge.record({
      requestId: request.requestId,
      requestVersion: request.requestVersion,
      status: 'failed',
      requestedWorkspace,
      error: errorMessage(error)
    })
  } catch {
    // The receipt store is fail-closed. A conflicting request id, unsupported
    // protocol version, malformed prior receipt, or filesystem write failure
    // must not be hidden by manufacturing alternate evidence.
  }
}

export async function runWorkspaceActivation(
  request: WorkspaceActivationRequest,
  bridge: WorkspaceActivationBridge,
  activateWorkspace: (path: string) => Promise<null | string>
): Promise<WorkspaceActivationResult> {
  let prepared: WorkspaceActivationPrepareResult

  try {
    prepared = await bridge.prepare({
      requestId: request.requestId,
      requestVersion: request.requestVersion,
      requestedWorkspace: request.path
    })
  } catch (error) {
    await recordFailure(
      bridge,
      request,
      request.path,
      error
    )

    return 'failed'
  }

  if (prepared.idempotent_replay) {
    return 'replayed'
  }

  try {
    const activatedWorkspace = await activateWorkspace(
      prepared.requested_workspace
    )

    if (!activatedWorkspace) {
      throw new Error('Hermes did not resolve an activated workspace.')
    }

    await bridge.record({
      requestId: request.requestId,
      requestVersion: request.requestVersion,
      status: 'activated',
      requestedWorkspace: prepared.requested_workspace,
      activatedWorkspace
    })

    return 'activated'
  } catch (error) {
    await recordFailure(
      bridge,
      request,
      prepared.requested_workspace,
      error
    )

    return 'failed'
  }
}
