export type ApplicationExecutionProvider =
  | 'linkedin'
  | 'naukri'
  | 'unstop'
  | 'internshala'
  | 'indeed'
  | 'company_careers'

export interface AuthorizedApplicationSite {
  host: string
  provider: 'company_careers'
  automation_permitted: true
  submission_permitted: boolean
  path_prefixes: string[]
}

export interface FormFieldDescriptor {
  id: string
  type: string
  label: string
  name: string
  placeholder: string
  autocomplete: string
  required: boolean
  visible: boolean
}

export interface VerifiedApplicationProfile {
  fullName: string
  email: string
  phone: string
  location: string
  linkedinUrl: string
  githubUrl: string
  portfolioUrl: string
  degree: string
  institution: string
  graduationYear: string
  skills: string
  experienceCompany: string
  experienceTitle: string
  certifications: string
}

export interface FieldMapping {
  fieldId: string
  kind: 'text' | 'resume'
  value?: string
}

export interface FormEvaluation {
  mappings: FieldMapping[]
  unanswered: Array<{ fieldId: string; label: string; required: boolean }>
  blockers: string[]
  canSubmit: boolean
}

export function parseAuthorizedApplicationSites(raw: string | undefined): AuthorizedApplicationSite[] {
  if (!raw?.trim()) return []
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('APPLICATION_AUTOMATION_SITES_JSON must be a valid JSON array.')
  }
  if (!Array.isArray(value)) throw new Error('APPLICATION_AUTOMATION_SITES_JSON must be a JSON array.')
  if (value.length > 50) throw new Error('At most 50 application sites may be configured.')

  const seen = new Set<string>()
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`Application site ${index + 1} is invalid.`)
    }
    const site = entry as Record<string, unknown>
    const host = typeof site.host === 'string' ? site.host.trim().toLowerCase().replace(/\.$/, '') : ''
    if (
      !host
      || host.length > 253
      || host.includes('*')
      || host.includes('/')
      || host.includes(':')
      || !/^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))+$/.test(host)
      || isReservedHostname(host)
    ) {
      throw new Error(`Application site ${index + 1} must use an exact, public DNS hostname.`)
    }
    if (seen.has(host)) throw new Error(`Application site ${index + 1} duplicates ${host}.`)
    seen.add(host)
    if (site.provider !== 'company_careers') {
      throw new Error(`Application site ${index + 1} uses a provider without an authorized adapter.`)
    }
    if (site.automation_permitted !== true) {
      throw new Error(`Application site ${index + 1} must explicitly permit automation.`)
    }
    if (typeof site.submission_permitted !== 'boolean') {
      throw new Error(`Application site ${index + 1} must explicitly set submission_permitted to true or false.`)
    }
    const pathPrefixes = site.path_prefixes
    if (
      !Array.isArray(pathPrefixes)
      || !pathPrefixes.length
      || pathPrefixes.some((path) =>
        typeof path !== 'string'
        || !/^\/[A-Za-z\d._~/-]*$/.test(path)
        || path.startsWith('//')
        || path.includes('..')
      )
    ) {
      throw new Error(`Application site ${index + 1} must define allowed path_prefixes.`)
    }
    return {
      host,
      provider: 'company_careers',
      automation_permitted: true,
      submission_permitted: site.submission_permitted,
      path_prefixes: [...new Set(pathPrefixes)].slice(0, 20),
    }
  })
}

export function authorizeApplicationUrl(
  candidate: string,
  sites: AuthorizedApplicationSite[],
  operation: 'prepare' | 'submit',
): AuthorizedApplicationSite {
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    throw new Error('Application URL is invalid.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIpLiteral(url.hostname)) {
    throw new Error('Only public HTTPS application URLs without credentials or custom ports are allowed.')
  }
  const site = sites.find((item) => item.host === url.hostname.toLowerCase())
  if (!site || !site.automation_permitted) {
    throw new Error('This company career site is not explicitly approved for browser automation.')
  }
  if (!isApplicationPathAllowed(url.pathname, site)) {
    throw new Error('This application URL is outside the approved path prefixes.')
  }
  if (operation === 'submit' && !site.submission_permitted) {
    throw new Error('This site is approved for form preparation only, not automated submission.')
  }
  return site
}

export function isOwnedResumeStoragePath(storagePath: string, userId: string): boolean {
  const segments = storagePath.split('/')
  return segments.length === 2
    && segments[0] === userId
    && Boolean(segments[1])
    && segments[1] !== '.'
    && segments[1] !== '..'
}

export function isPermittedWebSocketUrl(candidate: string, host: string): boolean {
  try {
    const url = new URL(candidate)
    return url.protocol === 'wss:'
      && url.hostname.toLowerCase() === host.toLowerCase()
      && !url.username
      && !url.password
      && !url.port
  } catch {
    return false
  }
}

export function evaluateApplicationForm(
  fields: FormFieldDescriptor[],
  profile: VerifiedApplicationProfile,
  resumeAvailable: boolean,
): FormEvaluation {
  const result: FormEvaluation = { mappings: [], unanswered: [], blockers: [], canSubmit: false }
  for (const field of fields) {
    if (!field.visible || ['hidden', 'submit', 'button', 'reset'].includes(field.type.toLowerCase())) continue
    const description = `${field.label} ${field.name} ${field.placeholder} ${field.autocomplete}`.toLowerCase()
    const type = field.type.toLowerCase()

    if (isSecurityOrConsentField(description, type)) {
      result.blockers.push(`${field.label || field.name || field.type || 'A security or consent field'} requires user action.`)
      result.unanswered.push({ fieldId: field.id, label: field.label || field.name || field.type, required: field.required })
      continue
    }
    if (type === 'file' && /\b(resume|cv)\b/.test(description) && resumeAvailable) {
      result.mappings.push({ fieldId: field.id, kind: 'resume' })
      continue
    }
    if (type === 'file' && /\b(resume|cv)\b/.test(description) && !resumeAvailable) {
      result.blockers.push('A resume upload is required, but no verified resume is available.')
      result.unanswered.push({ fieldId: field.id, label: field.label || field.name || 'Resume', required: field.required })
      continue
    }

    const value = verifiedValueFor(description, type, profile)
    if (value) {
      result.mappings.push({ fieldId: field.id, kind: 'text', value })
      continue
    }

    result.unanswered.push({ fieldId: field.id, label: field.label || field.name || field.type, required: field.required })
    if (
      field.required
      || type === 'textarea'
      || type === 'select-one'
      || type === 'radio'
      || type === 'checkbox'
      || type === 'password'
    ) {
      result.blockers.push(`The field "${field.label || field.name || field.type}" needs user review.`)
    }
  }
  if (result.mappings.length === 0) {
    result.blockers.push('No supported application fields could be populated from verified profile data.')
  }
  result.canSubmit = result.blockers.length === 0
  return result
}

export function detectHumanVerification(pageText: string, pageUrl: string): string | null {
  const text = `${pageText}\n${pageUrl}`.toLowerCase()
  if (/\b(captcha|recaptcha|hcaptcha|security challenge|verify you are human|robot check)\b/.test(text)) {
    return 'A CAPTCHA or security challenge is present.'
  }
  if (/\b(one[- ]time password|verification code|two[- ]factor|two[- ]step|multi[- ]factor|mfa|otp)\b/.test(text)) {
    return 'An OTP or multi-factor verification step is present.'
  }
  if (/\b(sign in|log in|login|password)\b/.test(text) && /\b(password|sign in|log in|login)\b/.test(text)) {
    return 'The application requires an account login.'
  }
  return null
}

export function verifySubmissionConfirmation(
  text: string,
  initialText = '',
): { verified: boolean; reference: string } {
  const normalized = text.replace(/\s+/g, ' ').trim()
  const initial = initialText.replace(/\s+/g, ' ').trim()
  const confirmation = /\b(application (?:has been )?(?:submitted|received)|we (?:have )?received your application|thank you for applying|successfully applied|application complete|submission complete)\b/i
  const denial = /\b(?:not|never|unable to|failed to|could not|couldn't|hasn't|wasn't)\b.{0,40}\b(?:submit(?:ted)?|receive(?:d)?)\b/i
  if (!confirmation.test(normalized) || confirmation.test(initial) || denial.test(normalized)) {
    return { verified: false, reference: '' }
  }
  const reference = normalized.match(
    /\b(?:(?:application|confirmation|submission|tracking)\s+)?(?:reference|ref(?:erence)?|id|number|no\.?)(?:\s+(?:id|number|no\.?))?\s*(?::|#|-|\bis\b)?\s*([A-Z0-9][A-Z0-9/_-]{3,39})\b/i,
  )?.[1] || ''
  return { verified: true, reference: reference.slice(0, 80) }
}

function verifiedValueFor(
  description: string,
  type: string,
  profile: VerifiedApplicationProfile,
): string {
  if (isSensitiveQuestion(description)) return ''
  if ((type === 'email' || /\b(e-?mail)\b/.test(description)) && profile.email) return profile.email
  if ((type === 'tel' || /\b(phone|mobile|telephone)\b/.test(description)) && profile.phone) return profile.phone
  if (/\b(linkedin)\b/.test(description) && profile.linkedinUrl) return profile.linkedinUrl
  if (/\b(github)\b/.test(description) && profile.githubUrl) return profile.githubUrl
  if (/\b(portfolio|personal website|website url)\b/.test(description) && profile.portfolioUrl) return profile.portfolioUrl
  if (/\b(full name|your name|applicant name|candidate name)\b/.test(description) && profile.fullName) return profile.fullName
  if (/\b(degree|qualification)\b/.test(description) && profile.degree) return profile.degree
  if (/\b(university|college|institution)\b/.test(description) && profile.institution) return profile.institution
  if (/\b(graduation year|year graduated|year of graduation)\b/.test(description) && profile.graduationYear) return profile.graduationYear
  if (/\b(technical skills|skills)\b/.test(description) && profile.skills) return profile.skills
  if (/\b(previous company|previous employer|employer name)\b/.test(description) && profile.experienceCompany) return profile.experienceCompany
  if (/\b(previous role|previous job title|most recent job title)\b/.test(description) && profile.experienceTitle) return profile.experienceTitle
  if (/\b(certifications|certificates)\b/.test(description) && profile.certifications) return profile.certifications
  if (/\b(city|current location|location)\b/.test(description) && profile.location) return profile.location
  return ''
}

function isSensitiveQuestion(description: string): boolean {
  return /\b(salary|compensation|expected ctc|current ctc|gender|sex|race|ethnicity|disability|veteran|citizenship|visa|sponsorship|work authorization|legally authorized|criminal|background check|consent|terms|privacy|agree|certify|attest|authorize|eligible to work)\b/.test(description)
}

function isSecurityOrConsentField(description: string, type: string): boolean {
  return type === 'password'
    || type === 'checkbox'
    || type === 'radio'
    || /\b(captcha|recaptcha|hcaptcha|otp|verification code|security challenge|consent|terms|privacy|agree|certify|attest|authorize|work authorization|legally authorized|visa|sponsorship)\b/.test(description)
}

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')
}

function isReservedHostname(hostname: string): boolean {
  return isIpLiteral(hostname)
    || ['example.com', 'example.net', 'example.org']
      .some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
    || ['localhost', 'local', 'internal', 'test', 'invalid', 'example', 'home', 'lan']
      .some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`))
}

function isPathWithinPrefix(pathname: string, prefix: string): boolean {
  if (prefix === '/') return true
  const normalized = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix
  return pathname === normalized || pathname.startsWith(`${normalized}/`)
}

export function isApplicationPathAllowed(pathname: string, site: AuthorizedApplicationSite): boolean {
  return site.path_prefixes.some((prefix) => isPathWithinPrefix(pathname, prefix))
}
