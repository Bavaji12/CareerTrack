import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate } from 'react-router-dom'
import { KeyRound, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/FormControls'
import { supabase } from '@/lib/supabase'
import { hasPasswordRecoveryCallbackPayload } from '@/lib/authCallback'

const resetSchema = z
  .object({
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Must contain at least one number'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type ResetFormValues = z.infer<typeof resetSchema>

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const [serverError, setServerError] = React.useState('')
  const [sessionReady, setSessionReady] = React.useState(false)

  React.useEffect(() => {
    let active = true
    const params = new URLSearchParams(window.location.search)
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, '?'))
    const code = params.get('code')
    const tokenHash = params.get('token_hash')
    const otpType = params.get('type')
    const errorDescription = params.get('error_description') || hashParams.get('error_description')

    const prepareRecoverySession = async () => {
      if (errorDescription) {
        if (active) setServerError(errorDescription.replace(/\+/g, ' '))
        return
      }

      if (!hasPasswordRecoveryCallbackPayload(params, hashParams)) {
        if (active) {
          setServerError('This password reset link is missing or has expired. Request a new reset link.')
        }
        return
      }

      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code)
        if (!active) return
        if (error) {
          setServerError(error.message)
          return
        }
      }

      if (tokenHash && otpType === 'recovery') {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'recovery',
        })
        if (!active) return
        if (error) {
          setServerError(error.message)
          return
        }
      }

      const { data, error } = await supabase.auth.getSession()
      if (!active) return
      if (error) {
        setServerError(error.message)
        return
      }
      if (!data.session) {
        setServerError('This password reset link is invalid or has expired. Request a new reset link.')
        return
      }
      setSessionReady(true)
    }

    void prepareRecoverySession()
    return () => {
      active = false
    }
  }, [])

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({
    resolver: zodResolver(resetSchema),
  })

  const onSubmit = async (values: ResetFormValues) => {
    setServerError('')
    if (!sessionReady) {
      setServerError('Password reset verification is not ready. Request a new reset link.')
      return
    }
    const { error } = await supabase.auth.updateUser({
      password: values.password,
    })

    if (error) {
      setServerError(error.message)
      return
    }

    toast.success('Password updated successfully!')
    navigate('/dashboard', { replace: true })
  }

  return (
    <AuthLayout
      title="Set a new password"
      subtitle="Choose a strong password for your CareerTrack account."
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            {serverError}
          </div>
        )}

        <div>
          <Label htmlFor="password" required>
            New Password
          </Label>
          <Input
            id="password"
            type="password"
            placeholder="Min 8 chars, uppercase, lowercase & number"
            {...register('password')}
          />
          {errors.password && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.password.message}
            </p>
          )}
        </div>

        <div>
          <Label htmlFor="confirmPassword" required>
            Confirm New Password
          </Label>
          <Input
            id="confirmPassword"
            type="password"
            placeholder="Re-enter your new password"
            {...register('confirmPassword')}
          />
          {errors.confirmPassword && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.confirmPassword.message}
            </p>
          )}
        </div>

        <Button type="submit" className="w-full" disabled={!sessionReady || isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Updating password...
            </>
          ) : (
            <>
              <KeyRound className="h-4 w-4" />
              Update Password
            </>
          )}
        </Button>
      </form>
    </AuthLayout>
  )
}
