import { createClient } from 'npm:@supabase/supabase-js@2'
import { decryptOAuthToken } from '../_shared/googleOAuth.ts'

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
  if (!url || !anonKey || !serviceKey) return respond({ error: 'Gmail backend is not configured.' }, 503)

  const sessionClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session.' }, 401)

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: credential, error: lookupError } = await admin.from('oauth_credentials')
    .select('encrypted_refresh_token,refresh_token_iv')
    .eq('user_id', user.id)
    .eq('provider', 'gmail')
    .maybeSingle()
  if (lookupError) return respond({ error: lookupError.message }, 500)

  let revocationWarning = ''
  if (credential) {
    try {
      const refreshToken = await decryptOAuthToken(credential.encrypted_refresh_token, credential.refresh_token_iv)
      const response = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
      })
      if (!response.ok) revocationWarning = 'Local access was removed, but Google did not confirm remote token revocation.'
    } catch {
      revocationWarning = 'Local access was removed, but remote token revocation could not be confirmed.'
    }
  }

  const { error: disconnectError } = await admin.rpc('disconnect_gmail_account', {
    p_user_id: user.id,
    p_integration_available: Boolean(Deno.env.get('GOOGLE_CLIENT_ID')),
  })
  if (disconnectError) return respond({ error: 'Could not remove the stored Gmail authorization.' }, 500)
  return respond({ disconnected: true, revocation_warning: revocationWarning })
})
