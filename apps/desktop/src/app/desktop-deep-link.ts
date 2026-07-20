export interface DesktopDeepLinkPayload {
  kind: string
  name: string
  params: Record<string, string>
}

export type DesktopDeepLinkAction =
  | {
      kind: 'workspace-open'
      path: string
      requestId: string
      requestVersion: string
    }
  | { kind: 'blueprint'; command: string }
  | { kind: 'ignore' }

export function resolveDesktopDeepLink(
  payload: DesktopDeepLinkPayload | null | undefined
): DesktopDeepLinkAction {
  if (!payload) {
    return { kind: 'ignore' }
  }

  if (payload.kind === 'workspace' && payload.name === 'open') {
    const params = payload.params || {}
    const allowedParams = new Set(['path', 'request_id', 'v'])
    const hasUnknownParam = Object.keys(params).some(
      key => !allowedParams.has(key)
    )

    if (hasUnknownParam) {
      return { kind: 'ignore' }
    }

    const workspacePath = params.path?.trim() || ''
    const requestId = params.request_id?.trim()
    const requestVersion = params.v?.trim()

    return requestId && requestVersion === '1'
      ? {
          kind: 'workspace-open',
          path: workspacePath,
          requestId,
          requestVersion
        }
      : { kind: 'ignore' }
  }

  if (payload.kind !== 'blueprint' || !payload.name) {
    return { kind: 'ignore' }
  }

  const slots = Object.entries(payload.params || {})
    .map(([key, value]) => {
      const serializedValue = /\s/.test(value)
        ? `"${value.replace(/"/g, '\\"')}"`
        : value

      return `${key}=${serializedValue}`
    })
    .join(' ')

  return {
    kind: 'blueprint',
    command: `/blueprint ${payload.name}${slots ? ' ' + slots : ''}`
  }
}
