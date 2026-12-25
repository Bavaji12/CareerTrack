import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  KeyRound,
  Loader2,
  Moon,
  Save,
  Sun,
  Trash2,
  User,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label } from '@/components/ui/FormControls'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { calculateProfileCompletion } from '@/lib/profileCompletion'

const profileSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name is required'),
  phone: z.string().trim().optional(),
  college: z.string().trim().optional(),
  graduation_batch: z.string().trim().optional(),
  target_role: z.string().trim().optional(),
  headline: z.string().trim().optional(),
  location: z.string().trim().optional(),
  linkedin_url: z.string().trim().optional(),
  github_url: z.string().trim().optional(),
  portfolio_url: z.string().trim().optional(),
  match_threshold: z.number().min(0).max(100).optional(),
})

type ProfileValues = z.infer<typeof profileSchema>

const passwordSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Must contain at least one number'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type PasswordValues = z.infer<typeof passwordSchema>

export function ProfilePage() {
  const { user, profile, refreshProfile, signOut } = useAuth()
  const { theme, setTheme } = useTheme()
  const navigate = useNavigate()
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = React.useState('')
  const [deleting, setDeleting] = React.useState(false)
  const completion = calculateProfileCompletion(
    profile
      ? { ...profile, email: user?.email || profile.email || '' }
      : { email: user?.email || '' },
  )

  const profileForm = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      full_name: profile?.full_name || '',
      phone: profile?.phone || '',
      college: profile?.college || '',
      graduation_batch: profile?.graduation_batch || '',
      target_role: profile?.target_role || '',
      headline: profile?.headline || '',
      location: profile?.location || '',
      linkedin_url: profile?.linkedin_url || '',
      github_url: profile?.github_url || '',
      portfolio_url: profile?.portfolio_url || '',
      match_threshold: profile?.match_threshold ?? 75,
    },
  })

  React.useEffect(() => {
    if (profile) {
      profileForm.reset({
        full_name: profile.full_name || '',
        phone: profile.phone || '',
        college: profile.college || '',
        graduation_batch: profile.graduation_batch || '',
        target_role: profile.target_role || '',
        headline: profile.headline || '',
        location: profile.location || '',
        linkedin_url: profile.linkedin_url || '',
        github_url: profile.github_url || '',
        portfolio_url: profile.portfolio_url || '',
        match_threshold: profile.match_threshold ?? 75,
      })
    }
  }, [profile, profileForm])

  const passwordForm = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
  })

  const onSaveProfile = async (values: ProfileValues) => {
    if (!user) return
    const { error } = await supabase.from('profiles').upsert({
      id: user.id,
      email: user.email || '',
      full_name: values.full_name,
      phone: values.phone || '',
      college: values.college || '',
      graduation_batch: values.graduation_batch || '',
      target_role: values.target_role || '',
      headline: values.headline || '',
      location: values.location || '',
      linkedin_url: values.linkedin_url || '',
      github_url: values.github_url || '',
      portfolio_url: values.portfolio_url || '',
      match_threshold: values.match_threshold ?? 75,
    })

    if (error) {
      toast.error(error.message)
      return
    }

    await supabase.auth.updateUser({
      data: { full_name: values.full_name },
    })

    await refreshProfile()
    toast.success('Profile updated successfully!')
  }

  const onChangePassword = async (values: PasswordValues) => {
    const { error } = await supabase.auth.updateUser({
      password: values.newPassword,
    })

    if (error) {
      toast.error(error.message)
      return
    }

    passwordForm.reset({ newPassword: '', confirmPassword: '' })
    toast.success('Password changed successfully!')
  }

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') return
    setDeleting(true)
    const { error } = await supabase.rpc('delete_own_account')
    setDeleting(false)

    if (error) {
      toast.error(error.message || 'Failed to delete account.')
      return
    }

    await signOut()
    toast.success('Your account and all associated data have been permanently deleted.')
    navigate('/login', { replace: true })
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Profile & Settings
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Manage your personal details, security preferences, and appearance.
        </p>
      </div>

      <Card>
        <CardContent className="py-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Profile completion</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {completion.completed} of {completion.total} profile fields completed
              </p>
            </div>
            <span className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
              {completion.percentage}%
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-indigo-600 transition-[width]"
              style={{ width: `${completion.percentage}%` }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Personal Information */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <User className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Personal Information
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={profileForm.handleSubmit(onSaveProfile)}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <div>
              <Label htmlFor="full_name" required>
                Full Name
              </Label>
              <Input id="full_name" {...profileForm.register('full_name')} />
              {profileForm.formState.errors.full_name && (
                <p className="mt-1 text-xs text-red-600">
                  {profileForm.formState.errors.full_name.message}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="email">Email Address</Label>
              <Input id="email" value={user?.email || ''} disabled />
            </div>

            <div>
              <Label htmlFor="phone">Phone Number</Label>
              <Input
                id="phone"
                placeholder="+91 9876543210"
                {...profileForm.register('phone')}
              />
            </div>

            <div>
              <Label htmlFor="graduation_batch">Graduation Batch</Label>
              <Input
                id="graduation_batch"
                placeholder="2027"
                {...profileForm.register('graduation_batch')}
              />
            </div>

            <div>
              <Label htmlFor="college">College / University</Label>
              <Input
                id="college"
                placeholder="e.g. NIT / IIIT / B.Tech CSE"
                {...profileForm.register('college')}
              />
            </div>

            <div>
              <Label htmlFor="target_role">Target Role</Label>
              <Input
                id="target_role"
                placeholder="e.g. Software Development Engineer"
                {...profileForm.register('target_role')}
              />
            </div>

            <div>
              <Label htmlFor="headline">Professional Headline</Label>
              <Input id="headline" placeholder="Full Stack Developer" {...profileForm.register('headline')} />
            </div>

            <div>
              <Label htmlFor="location">Current Location</Label>
              <Input id="location" placeholder="City, Country" {...profileForm.register('location')} />
            </div>

            <div>
              <Label htmlFor="linkedin_url">LinkedIn URL</Label>
              <Input id="linkedin_url" placeholder="https://linkedin.com/in/..." {...profileForm.register('linkedin_url')} />
            </div>

            <div>
              <Label htmlFor="github_url">GitHub URL</Label>
              <Input id="github_url" placeholder="https://github.com/..." {...profileForm.register('github_url')} />
            </div>

            <div>
              <Label htmlFor="portfolio_url">Portfolio URL</Label>
              <Input id="portfolio_url" placeholder="https://..." {...profileForm.register('portfolio_url')} />
            </div>

            <div>
              <Label htmlFor="match_threshold">Job Match Threshold (%)</Label>
              <Input id="match_threshold" type="number" min="0" max="100" {...profileForm.register('match_threshold', { valueAsNumber: true })} />
            </div>

            <div className="sm:col-span-2 flex justify-end pt-2">
              <Button type="submit" disabled={profileForm.formState.isSubmitting}>
                {profileForm.formState.isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Profile
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Appearance */}
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Color Theme
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Switch between light and dark interface themes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant={theme === 'light' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setTheme('light')}
            >
              <Sun className="h-4 w-4" />
              Light
            </Button>
            <Button
              type="button"
              variant={theme === 'dark' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setTheme('dark')}
            >
              <Moon className="h-4 w-4" />
              Dark
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Change Password */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Change Password
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={passwordForm.handleSubmit(onChangePassword)}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <div>
              <Label htmlFor="newPassword" required>
                New Password
              </Label>
              <Input
                id="newPassword"
                type="password"
                placeholder="Min 8 chars, upper, lower & digit"
                {...passwordForm.register('newPassword')}
              />
              {passwordForm.formState.errors.newPassword && (
                <p className="mt-1 text-xs text-red-600">
                  {passwordForm.formState.errors.newPassword.message}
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
                placeholder="Re-enter new password"
                {...passwordForm.register('confirmPassword')}
              />
              {passwordForm.formState.errors.confirmPassword && (
                <p className="mt-1 text-xs text-red-600">
                  {passwordForm.formState.errors.confirmPassword.message}
                </p>
              )}
            </div>

            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" disabled={passwordForm.formState.isSubmitting}>
                {passwordForm.formState.isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                Update Password
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Danger Zone */}
      <Card className="border-red-200 dark:border-red-900/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
            <AlertTriangle className="h-4 w-4" />
            Danger Zone
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Delete Account
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Permanently delete your account, applications, interviews, assessments, reminders, and documents.
            </p>
          </div>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-4 w-4" />
            Delete Account
          </Button>
        </CardContent>
      </Card>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your account?"
        description="This action cannot be undone. All your job tracking data will be permanently erased."
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Type <span className="font-mono font-bold text-red-600">DELETE</span> below to confirm:
          </p>
          <Input
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder="Type DELETE"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteConfirmText !== 'DELETE' || deleting}
              onClick={handleDeleteAccount}
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Permanently Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
