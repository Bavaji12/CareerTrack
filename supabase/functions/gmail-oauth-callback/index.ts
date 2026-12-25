import { createClient } from 'npm:@supabase/supabase-js@2'
import { encryptOAuthToken, getAppRedirectUrl, getGoogleOAuthConfig, hashOpaqueState } from '../_shared/googleOAuth.ts'

function redirect(status: string): Response {
  try {
    return Response.redirect(getAppRedirectUrl(status), 303)
  } catch {
    return new Response('Google authorization finished, but APP_BASE_URL is not configured.', { status: 503 })
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'GET') return new Response('GET required', { status: 405 })
  const callbackUrl = new URL(request.url)
  const state = callbackUrl.searchParams.get('state')
  const code = callbackUrl.searchParams.get('code')
  if (!state) return redirect('error')

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!projectUrl || !serviceKey) return redirect('error')
  const admin = createClient(projectUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: states, error: stateError } = await admin.rpc('consume_oauth_state', {
    p_state_hash: await hashOpaqueState(state),
  })
  const pendingState = Array.isArray(states) ? states[0] : null
  if (stateError || !pendingState || pendingState.provider !== 'gmail') return redirect('expired')
  if (callbackUrl.searchParams.has('error')) return redirect('denied')
  if (!code) return redirect('error')

  try {
    const oauth = getGoogleOAuthConfig()
    const clientResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        redirect_uri: oauth.redirectUrl,
        grant_type: 'authorization_code',
      }),
    })
    const tokenResponse = await clientResponse.json()
    if (!clientResponse.ok || typeof tokenResponse.access_token !== 'string') {
      console.error('Google OAuth code exchange failed:', tokenResponse.error || clientResponse.status)
      return redirect('error')
    }

    const profileResponse = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
    })
    const profile = await profileResponse.json()
    if (!profileResponse.ok || typeof profile.emailAddress !== 'string') {
      console.error('Gmail profile lookup failed:', profile.error?.message || profileResponse.status)
      return redirect('error')
    }

    let refreshToken = typeof tokenResponse.refresh_token === 'string' ? tokenResponse.refresh_token : ''
    let storedRefresh = null
    if (refreshToken) {
      storedRefresh = await encryptOAuthToken(refreshToken)
      refreshToken = ''
    } else {
      const { data: existing, error: existingError } = await admin.from('oauth_credentials')
        .select('encrypted_refresh_token,refresh_token_iv')
        .eq('user_id', pendingState.user_id)
        .eq('provider', 'gmail')
        .maybeSingle()
      if (existingError) throw existingError
      if (!existing) return redirect('error')
      storedRefresh = {
        ciphertext: existing.encrypted_refresh_token,
        iv: existing.refresh_token_iv,
      }
    }

    const scopes = typeof tokenResponse.scope === 'string'
      ? tokenResponse.scope.split(/\s+/).filter(Boolean)
      : ['https://www.googleapis.com/auth/gmail.readonly']
    const { error: credentialError } = await admin.from('oauth_credentials').upsert({
      user_id: pendingState.user_id,
      provider: 'gmail',
      account_identifier: profile.emailAddress,
      encrypted_refresh_token: storedRefresh.ciphertext,
      refresh_token_iv: storedRefresh.iv,
      authorized_scopes: scopes,
    }, { onConflict: 'user_id,provider' })
    if (credentialError) throw credentialError

    const { error: accountError } = await admin.from('connected_accounts').upsert({
      user_id: pendingState.user_id,
      provider: 'gmail',
      account_identifier: profile.emailAddress,
      connection_method: 'google_oauth',
      connection_status: 'connected',
      integration_available: true,
      authorized_scopes: scopes,
      health_message: 'Gmail read-only authorization is active.',
      error_status: '',
    }, { onConflict: 'user_id,provider' })
    if (accountError) throw accountError
    return redirect('connected')
  } catch (error) {
    console.error('Gmail authorization could not be completed:', error instanceof Error ? error.message : 'Unknown error')
    return redirect('error')
  }
})
