import { createClient } from 'npm:@supabase/supabase-js@2'
import { syncCompanyCareerSources } from '../_shared/careerFeedDiscovery.ts'
import { parseCareerFeedSources } from '../_shared/jobProviders.ts'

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
  if (!url || !anonKey || !serviceKey) return respond({ error: 'Job discovery backend is not configured.' }, 503)

  const sessionClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session.' }, 401)

  let sources
  try {
    sources = parseCareerFeedSources(Deno.env.get('COMPANY_CAREER_SOURCES_JSON'))
  } catch (error) {
    return respond({ error: error instanceof Error ? error.message : 'Career source configuration is invalid.' }, 503)
  }
  if (!sources.length) {
    return respond({
      sources_configured: false,
      sources_checked: 0,
      discovered: 0,
      duplicates: 0,
      message: 'No operator-approved company career feeds are configured. Job-board connectors are unavailable without provider authorization.',
    })
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: syncClaimed, error: syncClaimError } = await admin.rpc('claim_connected_account_sync', {
    p_user_id: user.id,
    p_provider: 'company_careers',
    p_interval_seconds: 60,
    p_connection_method: 'public_feed',
  })
  if (syncClaimError) return respond({ error: syncClaimError.message }, 500)
  if (!syncClaimed) return respond({ error: 'Please wait one minute between career-feed syncs.' }, 429)

  const { data: preferences, error: preferencesError } = await admin.from('job_preferences')
    .select('*').eq('user_id', user.id).maybeSingle()
  if (preferencesError) return respond({ error: preferencesError.message }, 500)

  const result = await syncCompanyCareerSources(admin, user.id, sources, preferences)
  return respond(result)
})
