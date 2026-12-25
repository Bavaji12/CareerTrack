import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  buildGmailManualReviewDecision,
  classifyGmailMessage,
  findPotentialApplicationMatch,
  getIndependentGmailAuthenticationEvidence,
  type MatchableApplication,
} from '../_shared/gmailMatching.ts'
import { decryptOAuthToken, encryptOAuthToken, getGoogleOAuthConfig } from '../_shared/googleOAuth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface GmailPart {
  mimeType?: string
  body?: { data?: string }
  parts?: GmailPart[]
}

interface GmailMessage {
  id: string
  internalDate?: string
  snippet?: string
  payload?: {
    headers?: Array<{ name: string; value: string }>
    body?: { data?: string }
    parts?: GmailPart[]
  }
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
  const projectUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!projectUrl || !anonKey || !serviceKey) return respond({ error: 'Gmail backend is not configured.' }, 503)

  const sessionClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session.' }, 401)

  const admin = createClient(projectUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: account, error: accountError } = await admin.from('connected_accounts')
    .select('last_synced_at')
    .eq('user_id', user.id)
    .eq('provider', 'gmail')
    .eq('connection_status', 'connected')
    .maybeSingle()
  if (accountError) return respond({ error: accountError.message }, 500)
  if (!account) return respond({ error: 'Connect a Gmail account before syncing confirmations.' }, 409)

  const { data: credential, error: credentialError } = await admin.from('oauth_credentials')
    .select('encrypted_refresh_token,refresh_token_iv')
    .eq('user_id', user.id)
    .eq('provider', 'gmail')
    .maybeSingle()
  if (credentialError) return respond({ error: credentialError.message }, 500)
  if (!credential) return respond({ error: 'The encrypted Gmail authorization was not found. Reconnect Gmail.' }, 409)
  const { data: syncClaimed, error: syncClaimError } = await admin.rpc('claim_connected_account_sync', {
    p_user_id: user.id,
    p_provider: 'gmail',
    p_interval_seconds: 5 * 60,
    p_connection_method: 'google_oauth',
  })
  if (syncClaimError) return respond({ error: syncClaimError.message }, 500)
  if (!syncClaimed) return respond({ error: 'Gmail sync is limited to once every five minutes.' }, 429)
  const attemptTime = new Date().toISOString()

  try {
    const oauth = getGoogleOAuthConfig()
    const refreshToken = await decryptOAuthToken(credential.encrypted_refresh_token, credential.refresh_token_iv)
    const refreshResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    })
    const refreshed = await refreshResponse.json()
    if (!refreshResponse.ok || typeof refreshed.access_token !== 'string') {
      if (refreshed.error === 'invalid_grant') {
        const { error: statusError } = await admin.from('connected_accounts').update({
          connection_status: 'expired',
          health_message: '',
          error_status: 'Google authorization expired or was revoked. Reconnect Gmail.',
        }).eq('user_id', user.id).eq('provider', 'gmail')
        if (statusError) {
          return respond({ error: 'Gmail authorization expired, but the connection status could not be updated.' }, 500)
        }
      }
      return respond({ error: refreshed.error === 'invalid_grant' ? 'Gmail authorization expired. Reconnect the account.' : 'Could not refresh Gmail authorization.' }, 401)
    }
    if (typeof refreshed.refresh_token === 'string') {
      const rotated = await encryptOAuthToken(refreshed.refresh_token)
      const { error: rotationError } = await admin.from('oauth_credentials').update({
        encrypted_refresh_token: rotated.ciphertext,
        refresh_token_iv: rotated.iv,
      }).eq('user_id', user.id).eq('provider', 'gmail')
      if (rotationError) throw rotationError
    }

    const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages')
    listUrl.searchParams.set('maxResults', '50')
    const watermark = account.last_synced_at
      ? `after:${Math.floor((new Date(account.last_synced_at).getTime() - 24 * 60 * 60 * 1000) / 1000)}`
      : 'newer_than:30d'
    listUrl.searchParams.set('q', `${watermark} (application OR interview OR offer OR rejection OR assessment)`)
    const listResponse = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${refreshed.access_token}` },
    })
    const listed = await listResponse.json()
    if (!listResponse.ok) throw new Error(listed.error?.message || 'Gmail message search failed.')

    const { data: applications, error: applicationsError } = await admin.from('applications')
      .select('id,company_name,job_title,application_date,company_website,application_link,application_source,application_id')
      .eq('user_id', user.id)
    if (applicationsError) throw applicationsError
    const rows = (applications || []) as MatchableApplication[]
    const messages = (listed.messages || []) as Array<{ id: string }>
    let recorded = 0
    let reviewCandidates = 0

    for (const messageStub of messages) {
      if (!messageStub.id) continue
      const messageResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageStub.id)}?format=full`,
        { headers: { Authorization: `Bearer ${refreshed.access_token}` } },
      )
      const messageData = await messageResponse.json() as GmailMessage & { error?: { message?: string } }
      if (!messageResponse.ok) throw new Error(messageData.error?.message || 'Gmail message retrieval failed.')
      const headers = messageData.payload?.headers || []
      const subject = headerValue(headers, 'subject').slice(0, 500)
      const sender = headerValue(headers, 'from').slice(0, 500)
      const body = extractMessageText(messageData.payload).slice(0, 20_000)
      const receivedAt = messageData.internalDate
        ? new Date(Number(messageData.internalDate)).toISOString()
        : new Date().toISOString()
      const classified = classifyGmailMessage(subject, `${body}\n${messageData.snippet || ''}`)
      const candidate = findPotentialApplicationMatch(
        subject,
        body,
        receivedAt,
        rows,
      )
      const independentAuthenticationEvidence = getIndependentGmailAuthenticationEvidence(headers)
      const decision = buildGmailManualReviewDecision(
        candidate,
        classified.confirmationReference,
        independentAuthenticationEvidence,
      )
      const { data: actions, error: recordError } = await admin.rpc('record_gmail_message', {
        p_user_id: user.id,
        p_external_message_id: messageStub.id,
        p_subject: subject,
        p_sender: sender,
        p_received_at: receivedAt,
        p_event_type: classified.eventType,
        p_application_id: decision.applicationId,
        p_confirmation_reference: decision.confirmationReference,
        p_next_status: decision.nextStatus,
        p_metadata: decision.metadata,
      })
      if (recordError) throw recordError
      const action = Array.isArray(actions) ? actions[0] : actions
      if (action?.recorded) recorded += 1
      if (candidate) reviewCandidates += 1
    }

    const { error: healthError } = await admin.from('connected_accounts').update({
      last_synced_at: new Date().toISOString(),
      last_attempted_at: attemptTime,
      connection_status: 'connected',
      health_message: `Gmail sync completed. Recorded ${recorded} new messages; ${reviewCandidates} potential matches are available for manual review. No application statuses were changed.`,
      error_status: '',
    }).eq('user_id', user.id).eq('provider', 'gmail')
    if (healthError) throw healthError
    return respond({
      messages_checked: messages.length,
      messages_recorded: recorded,
      applications_matched: 0,
      review_candidates: reviewCandidates,
      statuses_updated: 0,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gmail sync failed.'
    const { error: healthError } = await admin.from('connected_accounts').update({
      health_message: '',
      error_status: message.slice(0, 500),
    }).eq('user_id', user.id).eq('provider', 'gmail')
    if (healthError) {
      return respond({ error: 'Gmail sync failed and its connection health status could not be updated.' }, 502)
    }
    return respond({ error: message }, 502)
  }
})

function headerValue(headers: Array<{ name: string; value: string }>, name: string): string {
  return headers.find((header) => header.name.toLowerCase() === name)?.value || ''
}

function extractMessageText(payload: GmailMessage['payload']): string {
  if (!payload) return ''
  const plainText: string[] = []
  const htmlText: string[] = []
  const visit = (part: GmailPart) => {
    if (part.body?.data) {
      const decoded = decodeBase64Url(part.body.data)
      if (part.mimeType === 'text/plain') plainText.push(decoded)
      else if (part.mimeType === 'text/html') htmlText.push(decoded)
    }
    part.parts?.forEach(visit)
  }
  visit(payload)
  return (plainText.length ? plainText : htmlText)
    .join('\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)))
}
