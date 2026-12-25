import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { ProtectedRoute, PublicOnlyRoute } from '@/components/auth/ProtectedRoute'
import { AppShell } from '@/components/layout/AppShell'
import { AuthProvider } from '@/contexts/AuthContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { ApplicationFormPage } from '@/pages/ApplicationFormPage'
import { ApplicationsPage } from '@/pages/ApplicationsPage'
import { AssessmentsPage } from '@/pages/AssessmentsPage'
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage'
import { LoginPage } from '@/pages/auth/LoginPage'
import { RegisterPage } from '@/pages/auth/RegisterPage'
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage'
import { CompaniesPage } from '@/pages/CompaniesPage'
import { CompanyDetailsPage } from '@/pages/CompanyDetailsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { ImportExportPage } from '@/pages/ImportExportPage'
import { InterviewsPage } from '@/pages/InterviewsPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { RemindersPage } from '@/pages/RemindersPage'
import { ResumeManagerPage } from '@/pages/ResumeManagerPage'
import { JobsPage } from '@/pages/JobsPage'
import { AutomationPage } from '@/pages/AutomationPage'
import { AuthCallbackPage } from '@/pages/auth/AuthCallbackPage'
import { ConnectedAccountsPage } from '@/pages/ConnectedAccountsPage'

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Auth Routes */}
            <Route element={<PublicOnlyRoute />}>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            </Route>

            {/* Password recovery callback */}
              <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Protected App Routes */}
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShell />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/applications" element={<ApplicationsPage />} />
                <Route path="/applications/new" element={<ApplicationFormPage />} />
                <Route path="/applications/:id/edit" element={<ApplicationFormPage />} />
                <Route path="/interviews" element={<InterviewsPage />} />
                <Route path="/assessments" element={<AssessmentsPage />} />
                <Route path="/reminders" element={<RemindersPage />} />
                <Route path="/companies" element={<CompaniesPage />} />
                <Route path="/companies/:id" element={<CompanyDetailsPage />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/import-export" element={<ImportExportPage />} />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/resumes" element={<ResumeManagerPage />} />
                <Route path="/jobs" element={<JobsPage />} />
                <Route path="/job-matches" element={<Navigate to="/jobs" replace />} />
                <Route path="/automation" element={<AutomationPage />} />
                <Route path="/connected-accounts" element={<ConnectedAccountsPage />} />
              </Route>
            </Route>

            {/* Default & Fallback */}
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
          <Toaster position="top-right" richColors closeButton />
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  )
}
