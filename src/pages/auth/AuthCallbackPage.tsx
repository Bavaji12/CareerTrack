import * as React from 'react'
import { CheckCircle2, Loader2, LogIn } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { Button } from '@/components/ui/Button'
import { supabase } from '@/lib/supabase'
import { evaluateEmailConfirmation, hasSupabaseAuthCallbackPayload } from '@/lib/authCallback'

export function AuthCallbackPage() {
  const [status, setStatus] = React.useState<'loading' | 'success' | 'error'>('loading')
  const [message, setMessage] = React.useState('Confirming your email...')

  React.useEffect(() => {
    let active = true

    const verify = async () => {
      const params = new URLSearchParams(window.location.search)
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, '?'))
      const errorDescription =
        params.get('error_description') ||
        hashParams.get('error_description')

      if (errorDescription) {
        if (active) {
          setStatus('error')
          setMessage(errorDescription.replace(/\+/g, ' '))
        }
        return
      }

      const code = params.get('code')
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code)
        if (!active) return
        if (error) {
          setStatus('error')
          setMessage(error.message)
          return
        }
      }

      const tokenHash = params.get('token_hash')
      const otpType = params.get('type')
      if (tokenHash && otpType) {
        const supportedType = ['signup', 'email', 'email_change', 'magiclink', 'recovery'].includes(otpType)
          ? otpType as 'signup' | 'email' | 'email_change' | 'magiclink' | 'recovery'
          : null
        if (!supportedType) {
          if (active) {
            setStatus('error')
            setMessage('The confirmation link is invalid or has expired.')
          }
          return
        }
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: supportedType,
        })
        if (!active) return
        if (error) {
          setStatus('error')
          setMessage(error.message)
          return
        }
      }

      if (!hasSupabaseAuthCallbackPayload(params, hashParams)) {
        if (active) {
          setStatus('error')
          setMessage('The confirmation link is missing or has expired. Request a new verification email.')
        }
        return
      }

      const { data, error } = await supabase.auth.getSession()
      if (!active) return

      if (error) {
        setStatus('error')
        setMessage(error.message)
      } else {
        const result = evaluateEmailConfirmation(params, hashParams, data.session?.user ?? null)
        if (!result.verified) {
          setStatus('error')
          setMessage(result.message)
          return
        }
        setStatus('success')
        setMessage(result.message)
      }
    }

    void verify()
    return () => {
      active = false
    }
  }, [])

  return (
    <AuthLayout
      title={status === 'success' ? 'Email verified successfully' : status === 'error' ? 'Verification could not be completed' : 'Confirming your email'}
      subtitle="CareerTrack account authentication"
      showFounderBranding
    >
      <div className="space-y-5 text-center">
        {status === 'loading' ? (
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-indigo-600" />
        ) : status === 'success' ? (
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300">
            <CheckCircle2 className="h-8 w-8" />
          </span>
        ) : (
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300">
            !
          </span>
        )}

        <p className={status === 'error'
          ? 'text-sm text-red-700 dark:text-red-300'
          : 'text-sm text-slate-600 dark:text-slate-300'}>
          {message}
        </p>

        {status !== 'loading' && (
          <Link to="/login" className="block">
            <Button className="w-full">
              <LogIn className="h-4 w-4" />
              {status === 'success' ? 'Continue to login' : 'Back to login'}
            </Button>
          </Link>
        )}
      </div>
    </AuthLayout>
  )
}
