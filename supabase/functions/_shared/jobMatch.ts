function normalize(value: string) {
  return value.trim().toLocaleLowerCase()
}

export function evaluateJobMatch(input: {
  requiredSkills: string[]
  profileSkills: string[]
  profileLocation: string
  jobLocation: string
  projectSkills: string[]
}) {
  const { requiredSkills, profileSkills, profileLocation, jobLocation, projectSkills } = input
  const normalizedProfileSkills = profileSkills.map(normalize)
  const matchingSkills = requiredSkills.filter((skill) => normalizedProfileSkills.includes(normalize(skill)))
  const missingSkills = requiredSkills.filter((skill) => !normalizedProfileSkills.includes(normalize(skill)))
  const weights: Record<string, number> = {}
  let weightedScore = 0
  let availableWeight = 0

  if (requiredSkills.length) {
    weights.skills = 60
    weightedScore += (matchingSkills.length / requiredSkills.length) * 60
    availableWeight += 60
  }
  if (profileLocation && jobLocation) {
    weights.location = 10
    weightedScore += normalize(jobLocation).includes(normalize(profileLocation)) ? 10 : 0
    availableWeight += 10
  }
  const normalizedProjectSkills = new Set(projectSkills.map(normalize))
  if (normalizedProjectSkills.size && requiredSkills.length) {
    const projectMatches = requiredSkills.filter((skill) => normalizedProjectSkills.has(normalize(skill))).length
    weights.projectRelevance = 15
    weightedScore += (projectMatches / requiredSkills.length) * 15
    availableWeight += 15
  }

  const score = availableWeight
    ? Math.max(0, Math.min(100, Math.round((weightedScore / availableWeight) * 100)))
    : 0
  return {
    score,
    matchingSkills,
    missingSkills,
    eligibilityStatus: 'Unknown',
    availableWeights: weights,
    availableWeight,
  }
}
