import { sign, verify, type KeyObject } from 'node:crypto'
import {
  authorizeApplicationUrl,
  type AuthorizedApplicationSite,
  type VerifiedApplicationProfile,
} from '../../../supabase/functions/_shared/applicationExecution.ts'

export interface BrowserTaskInstruction {
  version: 1
  taskId: string
  userId: string
  nonce: string
  issuedAt: number
  expiresAt: number
  applicationUrl: string
  site: AuthorizedApplicationSite
  action: 'prepare' | 'submit'
  userApprovedAt: string | null
  executionToken: string
  submissionToken: string | null
  callbackUrl: string
  profile: VerifiedApplicationProfile
  resume: {
    fileName: string
    fileType: string
    base64: string
  }
}

export interface SignedBrowserTask {
  instruction: BrowserTaskInstruction
  signature: string
}

export interface BrowserTaskResult {
  taskId: string
  status: 'prepared' | 'awaiting_user_action' | 'submitted' | 'failed' | 'verification_unknown'
  confirmationVerified: boolean
  formFields: BrowserFormField[]
  unansweredFields: BrowserUnansweredField[]
  confirmationReference: string
  detail: string
}

export interface BrowserFormField {
  id: string
  label: string
  required: boolean
  mapped: boolean
}

export interface BrowserUnansweredField {
  fieldId: string
  label: string
  required: boolean
}

const taskLifetimeMs = 3 * 60 * 1000
const maximumResumeBase64Length = 14 * 1024 * 1024
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const instructionKeys = [
  'version', 'taskId', 'userId', 'nonce', 'issuedAt', 'expiresAt', 'applicationUrl',
  'site', 'action', 'userApprovedAt', 'executionToken', 'submissionToken', 'callbackUrl', 'profile', 'resume',
]
const profileKeys = [
  'fullName', 'email', 'phone', 'location', 'linkedinUrl', 'githubUrl', 'portfolioUrl',
  'degree', 'institution', 'graduationYear', 'skills', 'experienceCompany',
  'experienceTitle', 'certifications',
]
const siteKeys = ['host', 'provider', 'automation_permitted', 'submission_permitted', 'path_prefixes']

export function signBrowserTask(
  instruction: BrowserTaskInstruction,
  privateKey: string | Buffer | KeyObject,
): SignedBrowserTask {
  return {
    instruction,
    signature: sign(null, Buffer.from(JSON.stringify(instruction)), privateKey).toString('base64url'),
  }
}

export function verifyBrowserTask(
  envelope: unknown,
  publicKey: string | Buffer | KeyObject,
  authorizedSites: AuthorizedApplicationSite[],
  now = Date.now(),
): BrowserTaskInstruction {
  if (!isRecord(envelope) || !hasExactKeys(envelope, ['instruction', 'signature'])) {
    throw new Error('Browser task envelope is invalid.')
  }
  if (!isRecord(envelope.instruction) || typeof envelope.signature !== 'string') {
    throw new Error('Browser task signature is missing.')
  }

  let signature: Buffer
  try {
    signature = Buffer.from(envelope.signature, 'base64url')
  } catch {
    throw new Error('Browser task signature is malformed.')
  }
  if (!signature.length || !verify(
    null,
    Buffer.from(JSON.stringify(envelope.instruction)),
    publicKey,
    signature,
  )) {
    throw new Error('Browser task signature is invalid.')
  }

  if (!isBrowserTaskInstruction(envelope.instruction)) {
    throw new Error('Browser task contains an unsupported or unexpected field.')
  }
  const instruction = envelope.instruction
  if (
    !uuidPattern.test(instruction.taskId)
    || !uuidPattern.test(instruction.userId)
    || !uuidPattern.test(instruction.nonce)
    || instruction.issuedAt > now + 30_000
    || instruction.expiresAt <= now
    || instruction.expiresAt <= instruction.issuedAt
    || instruction.expiresAt - instruction.issuedAt > taskLifetimeMs
  ) {
    throw new Error('Browser task is expired or has invalid identity/timing claims.')
  }
  if (instruction.action !== 'prepare' && instruction.action !== 'submit') {
    throw new Error('Browser task action is not permitted.')
  }
  const configuredSite = authorizedSites.find((site) => site.host === instruction.site.host)
  if (
    !configuredSite
    || configuredSite.provider !== instruction.site.provider
    || configuredSite.automation_permitted !== instruction.site.automation_permitted
    || configuredSite.submission_permitted !== instruction.site.submission_permitted
    || JSON.stringify(configuredSite.path_prefixes) !== JSON.stringify(instruction.site.path_prefixes)
  ) {
    throw new Error('Browser task site is not in the runner allowlist.')
  }
  authorizeApplicationUrl(
    instruction.applicationUrl,
    authorizedSites,
    instruction.action,
  )
  if (instruction.action === 'submit') {
    if (
      !configuredSite.submission_permitted
      || typeof instruction.userApprovedAt !== 'string'
      || !Number.isFinite(Date.parse(instruction.userApprovedAt))
      || typeof instruction.submissionToken !== 'string'
      || !/^[a-f\d]{64}$/i.test(instruction.submissionToken)
    ) {
      throw new Error('Browser task has no valid per-application submission approval.')
    }
  } else if (instruction.submissionToken !== null) {
    throw new Error('Preparation tasks cannot carry submission credentials.')
  }
  if (
    typeof instruction.callbackUrl !== 'string'
    || !isPermittedCallbackUrl(instruction.callbackUrl)
  ) {
    throw new Error('Browser task callback must target the trusted worker.')
  }
  if (!/^[a-f\d]{64}$/i.test(instruction.executionToken)) {
    throw new Error('Browser task is missing its one-time execution credential.')
  }
  if (Object.values(instruction.profile).some((value) => typeof value !== 'string' || value.length > 10_000)) {
    throw new Error('Browser task profile contains invalid values.')
  }
  if (instruction.resume.base64.length > maximumResumeBase64Length) {
    throw new Error('Browser task resume is invalid or too large.')
  }
  return instruction
}

export function claimBrowserTaskNonce(
  replayedNonces: Map<string, number>,
  nonce: string,
  expiresAt: number,
  now = Date.now(),
): boolean {
  for (const [existingNonce, existingExpiry] of replayedNonces) {
    if (existingExpiry <= now) replayedNonces.delete(existingNonce)
  }
  if (replayedNonces.has(nonce) || replayedNonces.size >= 10_000) return false
  replayedNonces.set(nonce, expiresAt)
  return true
}

export async function requireBrowserExecutionClaim(
  claim: () => Promise<boolean>,
): Promise<void> {
  let claimed: boolean
  try {
    claimed = await claim()
  } catch {
    throw new Error('Browser task replay protection is unavailable.')
  }
  if (!claimed) throw new Error('Browser task replay claim was rejected.')
}

export function isBrowserTaskResult(value: unknown): value is BrowserTaskResult {
  if (!isRecord(value)) return false
  return hasExactKeys(value, [
    'taskId', 'status', 'confirmationVerified', 'formFields', 'unansweredFields', 'confirmationReference', 'detail',
  ])
    && typeof value.taskId === 'string'
    && value.taskId.length > 0
    && value.taskId.length <= 100
    && ['prepared', 'awaiting_user_action', 'submitted', 'failed', 'verification_unknown'].includes(String(value.status))
    && typeof value.confirmationVerified === 'boolean'
    && (value.status === 'submitted' ? value.confirmationVerified : !value.confirmationVerified)
    && Array.isArray(value.formFields)
    && value.formFields.length <= 200
    && value.formFields.every(isBrowserFormField)
    && Array.isArray(value.unansweredFields)
    && value.unansweredFields.length <= 200
    && value.unansweredFields.every(isBrowserUnansweredField)
    && typeof value.confirmationReference === 'string'
    && value.confirmationReference.length <= 80
    && (value.confirmationReference === '' || /^[A-Z0-9][A-Z0-9/_-]{3,79}$/i.test(value.confirmationReference))
    && isBoundedText(value.detail, 2_000)
}

export function validateBrowserTaskResult(value: unknown, expectedTaskId: string): BrowserTaskResult {
  if (!isBrowserTaskResult(value)) {
    throw new Error('Browser runner returned an invalid task result.')
  }
  if (value.taskId !== expectedTaskId) {
    throw new Error('Browser runner returned a result for a different task.')
  }
  return value
}

function isBrowserFormField(value: unknown): value is BrowserFormField {
  if (!isRecord(value)) return false
  return hasExactKeys(value, ['id', 'label', 'required', 'mapped'])
    && isBoundedText(value.id, 100)
    && isBoundedText(value.label, 500)
    && typeof value.required === 'boolean'
    && typeof value.mapped === 'boolean'
}

function isBrowserUnansweredField(value: unknown): value is BrowserUnansweredField {
  if (!isRecord(value)) return false
  return hasExactKeys(value, ['fieldId', 'label', 'required'])
    && isBoundedText(value.fieldId, 100)
    && isBoundedText(value.label, 500)
    && typeof value.required === 'boolean'
}

function isBoundedText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && !hasDisallowedControlCharacters(value)
}

function hasDisallowedControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127) {
      return true
    }
  }
  return false
}

function isPermittedCallbackUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
      && url.hostname === 'trusted-worker'
      && url.port === '3002'
      && url.pathname === '/authorize-submit'
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
  } catch {
    return false
  }
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value)
}

function isBrowserTaskInstruction(value: Record<string, unknown>): value is Record<string, unknown> & BrowserTaskInstruction {
  return hasExactKeys(value, instructionKeys)
    && value.version === 1
    && typeof value.taskId === 'string'
    && typeof value.userId === 'string'
    && typeof value.nonce === 'string'
    && typeof value.issuedAt === 'number'
    && typeof value.expiresAt === 'number'
    && typeof value.applicationUrl === 'string'
    && isAuthorizedSite(value.site)
    && (value.action === 'prepare' || value.action === 'submit')
    && (value.userApprovedAt === null || typeof value.userApprovedAt === 'string')
    && typeof value.executionToken === 'string'
    && (value.submissionToken === null || typeof value.submissionToken === 'string')
    && typeof value.callbackUrl === 'string'
    && isVerifiedProfile(value.profile)
    && isResumeInstruction(value.resume)
}

function isAuthorizedSite(value: unknown): value is AuthorizedApplicationSite {
  return isRecord(value)
    && hasExactKeys(value, siteKeys)
    && typeof value.host === 'string'
    && value.provider === 'company_careers'
    && value.automation_permitted === true
    && typeof value.submission_permitted === 'boolean'
    && Array.isArray(value.path_prefixes)
    && value.path_prefixes.every((prefix) => typeof prefix === 'string')
}

function isVerifiedProfile(value: unknown): value is VerifiedApplicationProfile {
  return isRecord(value)
    && hasExactKeys(value, profileKeys)
    && Object.values(value).every((field) => typeof field === 'string')
}

function isResumeInstruction(value: unknown): value is BrowserTaskInstruction['resume'] {
  return isRecord(value)
    && hasExactKeys(value, ['fileName', 'fileType', 'base64'])
    && typeof value.fileName === 'string'
    && typeof value.fileType === 'string'
    && typeof value.base64 === 'string'
    && /^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(value.base64)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
