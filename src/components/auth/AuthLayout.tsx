import * as React from 'react'
import { Briefcase, Moon, Sun, AlertTriangle } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { isSupabaseConfigured } from '@/lib/supabase'
import { FounderAuthBranding } from '@/components/auth/FounderAuthBranding'

export function AuthLayout({
  title,
  subtitle,
  children,
  showFounderBranding = false,
}: {
  title: string
  subtitle: string
  children: React.ReactNode
  showFounderBranding?: boolean
}) {
  const { theme, toggleTheme } = useTheme()

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-50 px-3 py-5 dark:bg-slate-950 sm:px-6 sm:py-8">
      <div className="auth-page-grid" aria-hidden="true" />
      <div className="absolute top-4 right-4 z-10">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 shadow-xs hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      <div
        className={
          showFounderBranding
            ? 'relative z-10 mx-auto grid w-full max-w-5xl overflow-hidden rounded-[28px] border border-white/70 bg-white/85 shadow-[0_24px_80px_-28px_rgba(15,23,42,0.35)] backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/90 lg:grid-cols-[0.92fr_1.08fr]'
            : 'relative z-10 mx-auto w-full max-w-md'
        }
      >
        {showFounderBranding && (
          <div className="auth-founder-panel border-b border-white/60 bg-gradient-to-br from-amber-50 via-orange-50 to-indigo-100 dark:border-slate-800 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950 lg:border-b-0 lg:border-r">
            <FounderAuthBranding />
          </div>
        )}

        <div className={showFounderBranding ? 'p-5 sm:p-7 lg:p-8' : 'w-full'}>
          {!showFounderBranding && (
            <div className="mb-7 flex flex-col items-center text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20">
                <Briefcase className="h-6 w-6" />
              </div>
              <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                CareerTrack
              </h1>
              <p className="mt-1 text-xs font-medium uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Personal Job Application Manager
              </p>
            </div>
          )}

          {!isSupabaseConfigured && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold">Supabase environment not configured</p>
                <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                  Add <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
                  <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to{' '}
                  <code className="font-mono">.env</code> and run{' '}
                  <code className="font-mono">supabase/schema.sql</code> to enable live auth & database storage.
                </p>
              </div>
            </div>
          )}

          <div className={
            showFounderBranding
              ? 'rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/95 sm:p-7'
              : 'rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900'
          }>
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              {title}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
          {children}
          </div>
        </div>
      </div>
    </div>
  )
}
