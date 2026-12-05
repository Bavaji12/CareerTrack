#LIVE LINK :https://careertrack-cp4m-9ddwwjmj7-bavaji12.vercel.app/login
# CareerTrack – Personal Job Application Manager

A full-stack, production-ready Job Application CRM & Analytics Portal built with React, TypeScript, Vite, Tailwind CSS, Recharts, SheetJS (`xlsx`), React Hook Form + Zod, and Supabase (PostgreSQL, Auth, Storage, Row Level Security).

## Features

- **Authentication & Security**:
  - Register, Login, Remember Me, Forgot Password, Reset Password, Logout.
  - Profile & Settings: update profile info, change password, light/dark theme, and account deletion with confirmation.
  - Strict Supabase Row Level Security (RLS) on all 7 tables and private Storage bucket (`careertrack-documents`).
- **Dynamic Dashboard**:
  - 14 real-time summary cards computed from database records.
  - 7 interactive Recharts visualizations (by month, source, company, job role, status distribution, selection vs rejection, interview progress).
- **Excel-Like Applications Table**:
  - Search, multi-filter (status, source, category, work mode), sorting, pagination, customizable columns, duplicate detection, and inline status editing.
  - Immutable `application_status_history` timeline on every status change.
- **Interview, Assessment & Reminder Tracking**:
  - Multi-round interview logging (questions asked, topics, feedback, next round).
  - Assessment tracking (platform, score, total marks, topics, result).
  - Priority-based reminders with overdue highlighting.
- **Company Dossier & File Management**:
  - Complete per-application details page with activity timeline, recruiter info, and secure document uploads (Resumes, JDs, Offer Letters, etc.).
- **Import / Export & Analytics**:
  - Import from `.xlsx`, `.xls`, or `.csv` with preview and duplicate detection.
  - Export to Excel or CSV.
  - Conversion rates, portal effectiveness, and monthly trends.

## Setup Instructions

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Create a Supabase Project**:
   - Create a new project at [supabase.com](https://supabase.com).
   - Open the **SQL Editor** in your Supabase dashboard and run the entire [`supabase/schema.sql`](./supabase/schema.sql) script. This creates all 7 tables, indexes, triggers, RLS policies, and the `careertrack-documents` storage bucket.

3. **Configure Environment Variables**:
   - Copy `.env.example` to `.env`:
     ```bash
     cp .env.example .env
     ```
   - Fill in your `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from **Project Settings -> API** in Supabase.

4. **Run the Development Server**:
   ```bash
   npm run dev
   ```
