export interface AuthCallbackSessionUser {
  email_confirmed_at?: string | null
}

export function hasSupabaseAuthCallbackPayload(
  query: URLSearchParams,
  hash: URLSearchParams,
) {
  return Boolean(
    query.get('code') ||
    query.get('token_hash') ||
    hash.get('access_token') ||
    hash.get('refresh_token') ||
    hash.get('code'),
  )
}

export function hasPasswordRecoveryCallbackPayload(
  query: URLSearchParams,
  hash: URLSearchParams,
) {
  const code = query.get('code')
  const tokenHash = query.get('token_hash')
  const otpType = query.get('type')
  const hasImplicitTokens = hash.has('access_token') || hash.has('refresh_token')

  if (code) return !otpType || otpType === 'recovery'
  if (tokenHash) return otpType === 'recovery'
  return hasImplicitTokens && hash.get('type') === 'recovery'
}

export function evaluateEmailConfirmation(
  query: URLSearchParams,
  hash: URLSearchParams,
  sessionUser: AuthCallbackSessionUser | null,
) {
  if (!hasSupabaseAuthCallbackPayload(query, hash)) {
    return {
      verified: false,
      message: 'The confirmation link is missing or has expired. Request a new verification email.',
    }
  }

  if (!sessionUser?.email_confirmed_at) {
    return {
      verified: false,
      message: 'The confirmation link is invalid or has expired. Request a new verification email.',
    }
  }

  return {
    verified: true,
    message: 'Email confirmed successfully. Your CareerTrack account is now verified.',
  }
}
