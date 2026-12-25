const forbiddenRunnerEnvironmentKeys = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY_FILE',
  'APPLICATION_TASK_SIGNING_PRIVATE_KEY_FILE',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
  'OAUTH_TOKEN_ENCRYPTION_KEY',
]

export interface BrowserRunnerExecutionState {
  inProgress: boolean
}

export function assertRunnerEnvironmentIsIsolated(environment: Record<string, string | undefined>) {
  const present = forbiddenRunnerEnvironmentKeys.filter((key) => environment[key])
  if (present.length) {
    throw new Error(`Browser runner received forbidden trusted-worker configuration: ${present.join(', ')}`)
  }
}

export function claimBrowserRunnerExecution(state: BrowserRunnerExecutionState): boolean {
  if (state.inProgress) return false
  state.inProgress = true
  return true
}

export interface MutualTlsPeer {
  subject?: {
    CN?: string | string[]
  }
  valid_from?: string
  valid_to?: string
}

export function authorizeMutualTlsPeer(
  tlsAuthorized: boolean,
  peer: MutualTlsPeer,
  expectedCommonName: string,
  now = Date.now(),
): boolean {
  if (!tlsAuthorized) return false
  const commonName = peer.subject?.CN
  if (Array.isArray(commonName) ? commonName.length !== 1 || commonName[0] !== expectedCommonName : commonName !== expectedCommonName) {
    return false
  }
  if (!peer.valid_from || !peer.valid_to) return false
  const notBefore = Date.parse(peer.valid_from)
  const notAfter = Date.parse(peer.valid_to)
  return Number.isFinite(notBefore)
    && Number.isFinite(notAfter)
    && notBefore <= now
    && now < notAfter
}
