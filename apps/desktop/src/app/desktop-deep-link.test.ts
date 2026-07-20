import { describe, expect, it } from 'vitest'

import { resolveDesktopDeepLink } from './desktop-deep-link'

describe('resolveDesktopDeepLink', () => {
  it('resolves the versioned workspace activation contract', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: '  C:\\AI-Workspace\\Apps\\Project Alpha  ',
          request_id: 'planner-hermes-project-alpha-1',
          v: '1'
        }
      })
    ).toEqual({
      kind: 'workspace-open',
      path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
      requestId: 'planner-hermes-project-alpha-1',
      requestVersion: '1'
    })
  })

  it('ignores workspace activation without request_id', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
          v: '1'
        }
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('ignores workspace activation without a protocol version', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
          request_id: 'planner-hermes-project-alpha-1'
        }
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('routes a blank workspace path through the v1 activation contract for a failed receipt', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: '   ',
          request_id: 'planner-hermes-project-alpha-1',
          v: '1'
        }
      })
    ).toEqual({
      kind: 'workspace-open',
      path: '',
      requestId: 'planner-hermes-project-alpha-1',
      requestVersion: '1'
    })
  })

  it('routes a missing workspace path through the v1 activation contract for a failed receipt', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          request_id: 'planner-hermes-project-alpha-1',
          v: '1'
        }
      })
    ).toEqual({
      kind: 'workspace-open',
      path: '',
      requestId: 'planner-hermes-project-alpha-1',
      requestVersion: '1'
    })
  })

  it('ignores an unsupported workspace activation protocol version', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
          request_id: 'planner-hermes-project-alpha-1',
          v: '2'
        }
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('ignores workspace activation with unknown parameters', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'open',
        params: {
          path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
          request_id: 'planner-hermes-project-alpha-1',
          v: '1',
          unexpected: 'value'
        }
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('ignores other workspace actions', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'workspace',
        name: 'close',
        params: {
          path: 'C:\\AI-Workspace\\Apps\\Project Alpha',
          request_id: 'planner-hermes-project-alpha-1',
          v: '1'
        }
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('preserves the existing Blueprint command contract', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'blueprint',
        name: 'morning-brief',
        params: {
          time: '08:00',
          title: 'Morning brief'
        }
      })
    ).toEqual({
      kind: 'blueprint',
      command: '/blueprint morning-brief time=08:00 title="Morning brief"'
    })
  })

  it('escapes quotes inside Blueprint slot values', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'blueprint',
        name: 'example',
        params: {
          title: 'Say "hello" now'
        }
      })
    ).toEqual({
      kind: 'blueprint',
      command: '/blueprint example title="Say \\"hello\\" now"'
    })
  })

  it('ignores unsupported deep-link kinds', () => {
    expect(
      resolveDesktopDeepLink({
        kind: 'unsupported',
        name: 'open',
        params: {}
      })
    ).toEqual({ kind: 'ignore' })
  })
})
