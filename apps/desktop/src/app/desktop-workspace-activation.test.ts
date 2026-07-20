import { describe, expect, it, vi } from 'vitest'

import {
  createWorkspaceActivationQueue,
  createWorkspaceActivationReadinessGate,
  runWorkspaceActivation
} from './desktop-workspace-activation'

describe('runWorkspaceActivation', () => {
  const request = {
    path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
    requestId: 'planner-hermes-project-alpha-1',
    requestVersion: '1'
  }

  it('records activated only after the actual workspace resolves', async () => {
    const prepare = vi.fn().mockResolvedValue({
      requested_workspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      idempotent_replay: false
    })
    const record = vi.fn().mockResolvedValue({})
    const activate = vi.fn().mockResolvedValue(
      'C:\\AI-Workspace\\Apps\\Project Alpha'
    )

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('activated')

    expect(prepare).toHaveBeenCalledWith({
      requestId: request.requestId,
      requestVersion: '1',
      requestedWorkspace: request.path
    })

    expect(activate).toHaveBeenCalledWith(
      'C:\\AI-Workspace\\Apps\\Project Alpha'
    )

    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith({
      requestId: request.requestId,
      requestVersion: '1',
      status: 'activated',
      requestedWorkspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      activatedWorkspace: 'C:\\AI-Workspace\\Apps\\Project Alpha'
    })
  })

  it('does not reactivate or rewrite an exact completed replay', async () => {
    const prepare = vi.fn().mockResolvedValue({
      requested_workspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      idempotent_replay: true
    })
    const record = vi.fn()
    const activate = vi.fn()

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('replayed')

    expect(activate).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
  })

  it('attempts a failed receipt when prepare rejects the request', async () => {
    const prepare = vi.fn().mockRejectedValue(
      new Error('Workspace directory does not exist.')
    )
    const record = vi.fn().mockResolvedValue({})
    const activate = vi.fn()

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('failed')

    expect(activate).not.toHaveBeenCalled()
    expect(record).toHaveBeenCalledWith({
      requestId: request.requestId,
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: request.path,
      error: 'Workspace directory does not exist.'
    })
  })

  it('records failed when workspace activation itself rejects', async () => {
    const prepare = vi.fn().mockResolvedValue({
      requested_workspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      idempotent_replay: false
    })
    const record = vi.fn().mockResolvedValue({})
    const activate = vi.fn().mockRejectedValue(
      new Error('Gateway config.get failed.')
    )

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('failed')

    expect(record).toHaveBeenCalledWith({
      requestId: request.requestId,
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      error: 'Gateway config.get failed.'
    })
  })

  it('records failed when activation does not return a resolved workspace', async () => {
    const prepare = vi.fn().mockResolvedValue({
      requested_workspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      idempotent_replay: false
    })
    const record = vi.fn().mockResolvedValue({})
    const activate = vi.fn().mockResolvedValue(null)

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('failed')

    expect(record).toHaveBeenCalledWith({
      requestId: request.requestId,
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      error: 'Hermes did not resolve an activated workspace.'
    })
  })

  it('falls back to failed evidence if activated receipt validation rejects', async () => {
    const prepare = vi.fn().mockResolvedValue({
      requested_workspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      idempotent_replay: false
    })
    const record = vi.fn()
      .mockRejectedValueOnce(
        new Error('Workspace activation mismatch.')
      )
      .mockResolvedValueOnce({})
    const activate = vi.fn().mockResolvedValue(
      'C:\\AI-Workspace\\Apps\\Other Project'
    )

    await expect(
      runWorkspaceActivation(
        request,
        { prepare, record },
        activate
      )
    ).resolves.toBe('failed')

    expect(record).toHaveBeenCalledTimes(2)
    expect(record.mock.calls[1][0]).toEqual({
      requestId: request.requestId,
      requestVersion: '1',
      status: 'failed',
      requestedWorkspace: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      error: 'Workspace activation mismatch.'
    })
  })
})

describe('createWorkspaceActivationQueue', () => {
  it('serializes overlapping activation tasks in arrival order', async () => {
    const enqueue = createWorkspaceActivationQueue()
    const events: string[] = []
    let releaseFirst!: () => void

    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve
    })

    const first = enqueue(async () => {
      events.push('first:start')
      await firstGate
      events.push('first:end')

      return 'activated'
    })

    const second = enqueue(async () => {
      events.push('second:start')
      events.push('second:end')

      return 'activated'
    })

    // Let the first queued task enter before releasing it.
    await Promise.resolve()

    expect(events).toEqual(['first:start'])

    releaseFirst()

    await expect(first).resolves.toBe('activated')
    await expect(second).resolves.toBe('activated')

    expect(events).toEqual([
      'first:start',
      'first:end',
      'second:start',
      'second:end'
    ])
  })

  it('continues processing after an unexpected queued task rejection', async () => {
    const enqueue = createWorkspaceActivationQueue()

    const first = enqueue(async () => {
      throw new Error('unexpected activation failure')
    })

    const second = enqueue(async () => 'replayed')

    await expect(first).rejects.toThrow(
      'unexpected activation failure'
    )

    await expect(second).resolves.toBe('replayed')
  })
})

describe('createWorkspaceActivationReadinessGate', () => {
  it('blocks cold-start activation until the gateway becomes open', async () => {
    const gate = createWorkspaceActivationReadinessGate()
    let released = false

    const waiting = gate.waitUntilReady().then(() => {
      released = true
    })

    await Promise.resolve()

    expect(released).toBe(false)

    gate.setReady(true)
    await waiting

    expect(released).toBe(true)
  })

  it('allows activation immediately when the gateway is already open', async () => {
    const gate = createWorkspaceActivationReadinessGate()

    gate.setReady(true)

    await expect(gate.waitUntilReady()).resolves.toBeUndefined()
  })

  it('blocks new activation work again after the gateway closes', async () => {
    const gate = createWorkspaceActivationReadinessGate()

    gate.setReady(true)
    await gate.waitUntilReady()

    gate.setReady(false)

    let released = false

    const waiting = gate.waitUntilReady().then(() => {
      released = true
    })

    await Promise.resolve()

    expect(released).toBe(false)

    gate.setReady(true)
    await waiting

    expect(released).toBe(true)
  })
})
