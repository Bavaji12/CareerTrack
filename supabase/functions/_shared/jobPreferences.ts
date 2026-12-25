interface PreferenceJob {
  title?: unknown
  company?: unknown
  location?: unknown
  work_mode?: unknown
  job_type?: unknown
  required_skills?: unknown
}

export function matchesJobPreferences(job: PreferenceJob, preferences: Record<string, unknown> | null) {
  if (!preferences) return true
  const includesText = (values: unknown, candidate: unknown) => {
    if (!Array.isArray(values) || !values.length) return true
    const text = String(candidate || '').toLocaleLowerCase()
    if (!text) return true
    return values.some((value) => text.includes(String(value).toLocaleLowerCase()))
  }
  const includesSkill = (values: unknown, candidate: unknown) => {
    if (!Array.isArray(values) || !values.length) return true
    const skills = Array.isArray(candidate) ? candidate.map((item) => String(item).toLocaleLowerCase()) : []
    if (!skills.length) return true
    return values.some((value) => skills.some((skill) => skill.includes(String(value).toLocaleLowerCase())))
  }
  const normalizeMode = (value: unknown) => String(value || '').replace(/[-\s]/g, '').toLocaleLowerCase()
  const workMode = normalizeMode(job.work_mode)
  const allowedModes = Array.isArray(preferences.work_modes)
    ? preferences.work_modes.map(normalizeMode)
    : []

  return includesText(preferences.preferred_locations, job.location)
    && includesText(preferences.preferred_companies, job.company)
    && includesText(preferences.job_titles, job.title)
    && includesText(preferences.preferred_categories, `${job.title} ${job.job_type}`)
    && includesText(preferences.employment_types, job.job_type)
    && (!workMode || !allowedModes.length || allowedModes.includes(workMode))
    && includesSkill(preferences.preferred_skills, job.required_skills)
}
