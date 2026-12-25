export type GmailEventType =
  | 'application_confirmation'
  | 'interview_invitation'
  | 'rejection'
  | 'assessment_invitation'
  | 'offer'
  | 'unclassified'

export interface MailEvent {
  eventType: GmailEventType
  confirmationReference: string
}

export interface MatchableApplication {
  id: string
  company_name: string
  job_title: string
  application_date: string
  company_website?: string | null
  application_link?: string | null
  application_source?: string | null
  application_id?: string | null
}

export function classifyGmailMessage(subject: string, body: string): MailEvent {
  const originalText = `${subject}\n${body}`
  const text = originalText.toLowerCase()
  if (/\b(rejection|not selected|unsuccessful|will not be moving forward|we regret to inform)\b/.test(text)) {
    return { eventType: 'rejection', confirmationReference: '' }
  }
  if (/\b(offer letter|employment offer|pleased to offer|job offer)\b/.test(text)) {
    return { eventType: 'offer', confirmationReference: '' }
  }
  if (/\b(interview invitation|invited to interview|schedule an interview|interview scheduled)\b/.test(text)) {
    return { eventType: 'interview_invitation', confirmationReference: '' }
  }
  if (/\b(assessment invitation|online assessment|coding assessment|assessment link)\b/.test(text)) {
    return { eventType: 'assessment_invitation', confirmationReference: '' }
  }
  if (/\b(application (has been )?(received|submitted)|thank you for applying|we have received your application|successfully applied)\b/.test(text)) {
    const explicitReference = originalText.match(
      /\b(?:application|confirmation|submission|tracking)\s*(?:reference|ref(?:erence)?|id|number|no\.?)\s*(?::|#|-|\bis\b)?\s*([A-Z0-9][A-Z0-9/_-]{3,39})\b/i,
    )?.[1]
    return {
      eventType: 'application_confirmation',
      confirmationReference: explicitReference || '',
    }
  }
  return { eventType: 'unclassified', confirmationReference: '' }
}

export function findPotentialApplicationMatch(
  subject: string,
  body: string,
  receivedAt: string,
  applications: MatchableApplication[],
): MatchableApplication | null {
  const message = normalize(`${subject} ${body}`)
  const emailDate = new Date(receivedAt)
  if (Number.isNaN(emailDate.valueOf())) return null
  const lowerBound = emailDate.valueOf() - 90 * 24 * 60 * 60 * 1000
  const matches = applications.filter((application) => {
    const applicationDate = new Date(application.application_date)
    if (Number.isNaN(applicationDate.valueOf()) || applicationDate.valueOf() > emailDate.valueOf() + 24 * 60 * 60 * 1000) return false
    if (applicationDate.valueOf() < lowerBound) return false

    const companyTerms = meaningfulTerms(application.company_name, COMPANY_SUFFIXES)
    const titleTerms = meaningfulTerms(application.job_title, JOB_TITLE_STOPWORDS)
    if (!companyTerms.length || !titleTerms.length) return false
    if (!companyTerms.every((term) => containsTerm(message, term))) return false
    if (!titleTerms.every((term) => containsTerm(message, term))) return false

    const messageReference = extractApplicationReference(`${subject}\n${body}`)
    const applicationReference = normalizeReference(application.application_id || '')
    return !messageReference || !applicationReference || messageReference === applicationReference
  })
  return matches.length === 1 ? matches[0] : null
}

export function getIndependentGmailAuthenticationEvidence(
  _headers: ReadonlyArray<{ name: string; value: string }>,
): null {
  // Gmail returns raw payload headers, not an independently verified auth verdict.
  return null
}

export interface GmailManualReviewDecision {
  applicationId: null
  nextStatus: null
  confirmationReference: ''
  metadata: {
    match_method: 'company_and_job_title_candidate' | 'unmatched'
    review_candidate_application_id: string | null
    authentication_evidence: 'unavailable_from_gmail_api'
    claimed_confirmation_reference: string | null
  }
}

export function buildGmailManualReviewDecision(
  candidate: MatchableApplication | null,
  claimedReference: string,
  _authenticationEvidence: null,
): GmailManualReviewDecision {
  return {
    applicationId: null,
    nextStatus: null,
    confirmationReference: '',
    metadata: {
      match_method: candidate ? 'company_and_job_title_candidate' : 'unmatched',
      review_candidate_application_id: candidate?.id || null,
      authentication_evidence: 'unavailable_from_gmail_api',
      claimed_confirmation_reference: claimedReference || null,
    },
  }
}

function extractApplicationReference(text: string): string {
  const value = text.match(
    /\b(?:application|confirmation|submission|tracking)\s*(?:reference|ref(?:erence)?|id|number|no\.?)\s*(?::|#|-|\bis\b)?\s*([A-Z0-9][A-Z0-9/_-]{3,39})\b/i,
  )?.[1]
  return value ? normalizeReference(value) : ''
}

function normalizeReference(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function meaningfulTerms(value: string, stopwords: Set<string>): string[] {
  return [...new Set(normalize(value).split(' '))]
    .filter((word) => word.length > 2 && !stopwords.has(word))
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

function containsTerm(text: string, term: string): boolean {
  return ` ${text} `.includes(` ${term} `)
}

const COMPANY_SUFFIXES = new Set([
  'inc', 'incorporated', 'llc', 'ltd', 'limited', 'corporation', 'corp', 'company', 'co',
  'private', 'pvt', 'technologies', 'technology', 'solutions', 'services', 'group',
])

const JOB_TITLE_STOPWORDS = new Set([
  'engineer', 'developer', 'analyst', 'manager', 'intern', 'senior', 'junior', 'lead',
  'staff', 'principal', 'associate', 'the', 'and', 'for', 'with', 'level', 'role',
  'software', 'application', 'applications', 'job', 'position', 'specialist',
])
