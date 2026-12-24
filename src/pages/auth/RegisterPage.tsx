import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Link, useNavigate } from 'react-router-dom'
import { CheckCircle2, Eye, EyeOff, Loader2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/FormControls'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { getAppUrl } from '@/lib/appUrl'

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters'),
    email: z.string().trim().email('Please enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type RegisterFormValues = z.infer<typeof registerSchema>

export function RegisterPage() {
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = React.useState(false)
  const [serverError, setServerError] = React.useState('')
  const [successMessage, setSuccessMessage] = React.useState('')
  const [registeredEmail, setRegisteredEmail] = React.useState('')
  const [resendSeconds, setResendSeconds] = React.useState(0)
  const [resending, setResending] = React.useState(false)

  React.useEffect(() => {
    if (resendSeconds <= 0) return
    const timer = window.setInterval(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [resendSeconds])

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  })

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError('')
    setSuccessMessage('')

    if (!isSupabaseConfigured) {
      setServerError('Supabase is not configured. Please add your .env credentials.')
      return
    }

    const { data, error } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        data: {
          full_name: values.fullName,
        },
        emailRedirectTo: `${getAppUrl()}/auth/callback?confirmed=1`,
      },
    })

    if (error) {
      if (
        error.message.toLowerCase().includes('already registered') ||
        error.message.toLowerCase().includes('user already exists')
      ) {
        setServerError('An account with this email already exists. Please login instead.')
      } else {
        setServerError(error.message)
      }
      return
    }

    // Supabase returns a user with empty identities array when duplicate email is registered with email confirmation enabled
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setServerError('An account with this email already exists. Please login instead.')
      return
    }

    if (data.session) {
      toast.success('Account created successfully! Welcome to CareerTrack.')
      navigate('/dashboard', { replace: true })
    } else {
      setRegisteredEmail(values.email)
      setResendSeconds(60)
      setSuccessMessage(
        'Registration successful! Please check your email inbox to confirm your account, then sign in.'
      )
      toast.success('Registration successful! Check your email to verify.')
    }
  }

  const resendVerification = async () => {
    if (!registeredEmail || resendSeconds > 0 || resending) return
    setResending(true)
    setServerError('')
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: registeredEmail,
    })
    setResending(false)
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
    setResendSeconds(60)
    setSuccessMessage('Verification email sent successfully.')
    toast.success('Verification email sent successfully.')
  }

  return (
    <AuthLayout
      title="Create your CareerTrack account"
      subtitle="Start organizing your job applications, interviews, and offers."
      showFounderBranding
    >
      {successMessage ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="font-semibold">Check your email</p>
              <p className="mt-1">{successMessage}</p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button className="w-full">Go to Login</Button>
          </Link>
          <div className="text-center">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={resendSeconds > 0 || resending}
              onClick={resendVerification}
            >
              {resending
                ? 'Resending...'
                : resendSeconds > 0
                  ? `Resend verification email in ${resendSeconds}s`
                  : 'Resend verification email'}
            </Button>
            {serverError && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400">{serverError}</p>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {serverError}
            </div>
          )}

          <div>
            <Label htmlFor="fullName" required>
              Full Name
            </Label>
            <Input
              id="fullName"
              placeholder="e.g. Aarav Sharma"
              autoComplete="name"
              {...register('fullName')}
            />
            {errors.fullName && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.fullName.message}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="email" required>
              Email Address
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

          <div>
            <Label htmlFor="password" required>
              Password
            </Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Min 8 chars, uppercase, lowercase & number"
                autoComplete="new-password"
                className="pr-10"
                {...register('password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {errors.password && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.password.message}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="confirmPassword" required>
              Confirm Password
            </Label>
            <Input
              id="confirmPassword"
              type={showPassword ? 'text' : 'password'}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              {...register('confirmPassword')}
            />
            {errors.confirmPassword && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.confirmPassword.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creating account...
              </>
            ) : (
              <>
                <UserPlus className="h-4 w-4" />
                Register
              </>
            )}
          </Button>

          <p className="pt-2 text-center text-sm text-slate-600 dark:text-slate-400">
            Already have an account?{' '}
            <Link
              to="/login"
              className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
            >
              Sign in
            </Link>
          </p>
        </form>
      )}
    </AuthLayout>
  )
}
