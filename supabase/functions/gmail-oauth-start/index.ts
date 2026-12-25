import { createClient } from 'npm:@supabase/supabase-js@2'
import { createOpaqueState, getGoogleOAuthConfig, hashOpaqueState, validateOAuthEncryptionKey } from '../_shared/googleOAuth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond({ error: 'POST required' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization) return respond({ error: 'Authentication required' }, 401)
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceKey) return respond({ error: 'OAuth backend is not configured.' }, 503)

  let oauth
  try {
    oauth = getGoogleOAuthConfig()
    await validateOAuthEncryptionKey()
  } catch (error) {
    return respond({ error: error instanceof Error ? error.message : 'Google OAuth is not configured.' }, 503)
  }

  const sessionClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session.' }, 401)

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: cleanupError } = await admin.from('oauth_states').delete().lt('expires_at', new Date().toISOString())
  if (cleanupError) return respond({ error: 'Could not prepare a secure OAuth session.' }, 500)
  const state = createOpaqueState()
  const { error: stateError } = await admin.from('oauth_states').insert({
    state_hash: await hashOpaqueState(state),
    user_id: user.id,
    provider: 'gmail',
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
  if (stateError) return respond({ error: 'Could not start Google authorization.' }, 500)

  const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorizationUrl.search = new URLSearchParams({
    client_id: oauth.clientId,
    redirect_uri: oauth.redirectUrl,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
    access_type: 'offline',
    prompt: 'consent',
    state,
  }).toString()
  return respond({ authorization_url: authorizationUrl.toString() })
})
