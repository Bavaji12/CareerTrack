import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const rememberMeKey = 'careertrack_remember_me'

function chooseSessionStorage(): Storage {
  return localStorage.getItem(rememberMeKey) === 'false'
    ? sessionStorage
    : localStorage
}

const sessionStorageAdapter = {
  getItem(key: string) {
    return chooseSessionStorage().getItem(key)
  },
  setItem(key: string, value: string) {
    chooseSessionStorage().setItem(key, value)
  },
  removeItem(key: string) {
    localStorage.removeItem(key)
    sessionStorage.removeItem(key)
  },
}

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-anon-public-key')
)

// Use fallback placeholder URL only to prevent createClient from throwing at module load
// when env vars are not yet configured; UI guards check `isSupabaseConfigured`.
export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: sessionStorageAdapter,
    },
  }
)
