import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/FormControls'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { getAppUrl } from '@/lib/appUrl'

const forgotSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
})

type ForgotFormValues = z.infer<typeof forgotSchema>

export function ForgotPasswordPage() {
  const [serverError, setServerError] = React.useState('')
  const [sent, setSent] = React.useState(false)
  const [resetEmail, setResetEmail] = React.useState('')
  const [resendSeconds, setResendSeconds] = React.useState(0)

  React.useEffect(() => {
    if (resendSeconds <= 0) return
    const timer = window.setInterval(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [resendSeconds])

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotFormValues>({
    resolver: zodResolver(forgotSchema),
  })

  const onSubmit = async (values: ForgotFormValues) => {
    setServerError('')
    if (!isSupabaseConfigured) {
      setServerError('Supabase is not configured. Please add your .env credentials.')
      return
    }

    const { error } = await supabase.auth.resetPasswordForEmail(values.email, {
      redirectTo: `${getAppUrl()}/reset-password`,
    })

    if (error) {
      const message = error.message.toLowerCase()
      if (message.includes('rate') || message.includes('too many')) {
        setServerError('Too many verification attempts. Please try again later.')
      } else if (message.includes('network') || message.includes('fetch')) {
        setServerError('Network error. Please check your connection and retry.')
      } else {
        setServerError(error.message)
      }
      return
    }

    setResetEmail(values.email)
    setResendSeconds(60)
    setSent(true)
    toast.success('Password reset instructions sent to your email.')
  }

  const resendReset = async () => {
    if (!resetEmail || resendSeconds > 0) return
    setServerError('')
    const { error } = await supabase.auth.resetPasswordForEmail(resetEmail, {
      redirectTo: `${getAppUrl()}/reset-password`,
    })
    if (error) {
      setServerError(error.message)
      return
    }
    setResendSeconds(60)
    toast.success('Password reset instructions sent to your email.')
  }

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your registered email and we'll send you a secure reset link."
      showFounderBranding
    >
      {sent ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="font-semibold">Reset link sent</p>
              <p className="mt-1">
                If an account exists with that email, you will receive a password reset link shortly.
              </p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button variant="outline" className="w-full">
              <ArrowLeft className="h-4 w-4" />
              Back to Login
            </Button>
          </Link>
          <Button type="button" variant="outline" className="w-full" disabled={resendSeconds > 0} onClick={resendReset}>
            {resendSeconds > 0 ? `Resend reset link in ${resendSeconds}s` : 'Resend reset link'}
          </Button>
          {serverError && <p className="text-center text-sm text-red-600 dark:text-red-400">{serverError}</p>}
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {serverError}
            </div>
          )}

          <div>
            <Label htmlFor="email" required>
              Registered Email Address
            </Label>
            <Input
              id="email"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              {...register('email')}
            />
            {errors.email && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.email.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending reset link...
              </>
            ) : (
              <>
                <Mail className="h-4 w-4" />
                Send Reset Link
              </>
            )}
          </Button>

          <Link
            to="/login"
            className="flex items-center justify-center gap-1.5 pt-2 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Login
          </Link>
        </form>
      )}
    </AuthLayout>
  )
}
