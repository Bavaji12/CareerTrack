// Supabase Edge Function scheduled via pg_cron or Supabase cron.
// This function only creates run records; actual discovery is credential-dependent.

import { createClient } from 'npm:@supabase/supabase-js@2'

Deno.serve(async (request) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (cronSecret && request.headers.get('x-cron-secret') !== cronSecret) {
    return new Response('Unauthorized', { status: 401 })
  }

  const authHeader = request.headers.get('Authorization')
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  )

  const { data: preferences, error } = await supabase
    .from('job_preferences')
    .select('user_id, enabled, schedule')
    .eq('enabled', true)
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 })

  let queued = 0
  for (const preference of preferences || []) {
    await supabase.from('automation_runs').insert({
      user_id: preference.user_id,
      status: 'Pending authorized integration',
      error: 'No authorized job feed credentials or integration are configured.',
    })
    queued += 1
  }

  void authHeader
  return new Response(JSON.stringify({ queued }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
