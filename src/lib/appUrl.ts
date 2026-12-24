export const CANONICAL_APP_URL = 'https://careertrack-by-bavaji.vercel.app'

export function getAppUrl() {
  const configuredUrl = import.meta.env.VITE_APP_URL as string | undefined
  const baseUrl = configuredUrl?.trim() || CANONICAL_APP_URL
  return baseUrl.replace(/\/+$/, '')
}
