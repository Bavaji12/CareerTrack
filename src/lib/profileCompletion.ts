export interface ProfileCompletionSource {
  full_name?: string | null
  email?: string | null
  phone?: string | null
  college?: string | null
  graduation_batch?: string | null
  target_role?: string | null
  headline?: string | null
  location?: string | null
  linkedin_url?: string | null
  github_url?: string | null
  portfolio_url?: string | null
}

const PLACEHOLDER_VALUES = new Set([
  'tbd',
  'unknown',
  'not specified',
  'n/a',
  'na',
  '-',
  'placeholder',
  'e.g.',
])

function isMeaningfulValue(value: string | null | undefined) {
  if (typeof value !== 'string') return false
  const normalized = value.trim().toLowerCase()
  return normalized.length > 0
    && !PLACEHOLDER_VALUES.has(normalized)
    && !normalized.startsWith('https://...')
}

const completedFields = (profile: ProfileCompletionSource) => [
  profile.full_name,
  profile.email,
  profile.phone,
  profile.college,
  profile.graduation_batch,
  profile.target_role,
  profile.headline,
  profile.location,
  profile.linkedin_url,
  profile.github_url,
  profile.portfolio_url,
].filter(isMeaningfulValue).length

export function calculateProfileCompletion(profile: ProfileCompletionSource) {
  const total = 11
  const completed = completedFields(profile)
  return {
    completed,
    total,
    percentage: Math.round((completed / total) * 100),
  }
}
