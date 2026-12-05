import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/utils'
import type {
  Application,
  Assessment,
  DocumentRecord,
  Interview,
  Reminder,
  StatusHistoryEntry,
} from '@/types/database'

export async function fetchApplications(userId: string): Promise<Application[]> {
  const { data, error } = await supabase
    .from('applications')
    .select('*')
    .eq('user_id', userId)
    .order('application_date', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as Application[]
}

export async function fetchApplicationById(
  id: string,
  userId: string
): Promise<Application | null> {
  const { data, error } = await supabase
    .from('applications')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(getErrorMessage(error))
  return data as Application | null
}

export async function createApplication(
  userId: string,
  payload: Omit<Application, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<Application> {
  const { data, error } = await supabase
    .from('applications')
    .insert({ ...payload, user_id: userId })
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))

  const app = data as Application

  // Record initial status in immutable history
  await supabase.from('application_status_history').insert({
    application_id: app.id,
    user_id: userId,
    previous_status: null,
    new_status: app.current_status,
    note: 'Application created',
  })

  return app
}

export async function updateApplication(
  id: string,
  userId: string,
  updates: Partial<Omit<Application, 'id' | 'user_id' | 'created_at' | 'updated_at'>>,
  previousStatus?: string
): Promise<Application> {
  const { data, error } = await supabase
    .from('applications')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))

  const updated = data as Application

  if (
    updates.current_status &&
    previousStatus !== undefined &&
    updates.current_status !== previousStatus
  ) {
    await supabase.from('application_status_history').insert({
      application_id: id,
      user_id: userId,
      previous_status: previousStatus,
      new_status: updates.current_status,
      note: `Status updated from ${previousStatus} to ${updates.current_status}`,
    })
  }

  return updated
}

export async function deleteApplication(id: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('applications')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
  if (error) throw new Error(getErrorMessage(error))
}

export async function fetchStatusHistory(
  applicationId: string,
  userId: string
): Promise<StatusHistoryEntry[]> {
  const { data, error } = await supabase
    .from('application_status_history')
    .select('*')
    .eq('application_id', applicationId)
    .eq('user_id', userId)
    .order('changed_at', { ascending: false })
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as StatusHistoryEntry[]
}

export async function fetchInterviews(
  userId: string,
  applicationId?: string
): Promise<Interview[]> {
  let query = supabase
    .from('interviews')
    .select('*')
    .eq('user_id', userId)
    .order('interview_date', { ascending: false })
  if (applicationId) {
    query = query.eq('application_id', applicationId)
  }
  const { data, error } = await query
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as Interview[]
}

export async function createInterview(
  userId: string,
  payload: Omit<Interview, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<Interview> {
  const { data, error } = await supabase
    .from('interviews')
    .insert({ ...payload, user_id: userId })
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Interview
}

export async function updateInterview(
  id: string,
  userId: string,
  updates: Partial<Omit<Interview, 'id' | 'user_id' | 'created_at' | 'updated_at'>>
): Promise<Interview> {
  const { data, error } = await supabase
    .from('interviews')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Interview
}

export async function deleteInterview(id: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('interviews')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
  if (error) throw new Error(getErrorMessage(error))
}

export async function fetchAssessments(
  userId: string,
  applicationId?: string
): Promise<Assessment[]> {
  let query = supabase
    .from('assessments')
    .select('*')
    .eq('user_id', userId)
    .order('assessment_date', { ascending: false })
  if (applicationId) {
    query = query.eq('application_id', applicationId)
  }
  const { data, error } = await query
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as Assessment[]
}

export async function createAssessment(
  userId: string,
  payload: Omit<Assessment, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<Assessment> {
  const { data, error } = await supabase
    .from('assessments')
    .insert({ ...payload, user_id: userId })
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Assessment
}

export async function updateAssessment(
  id: string,
  userId: string,
  updates: Partial<Omit<Assessment, 'id' | 'user_id' | 'created_at' | 'updated_at'>>
): Promise<Assessment> {
  const { data, error } = await supabase
    .from('assessments')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Assessment
}

export async function deleteAssessment(id: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('assessments')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
  if (error) throw new Error(getErrorMessage(error))
}

export async function fetchReminders(
  userId: string,
  applicationId?: string
): Promise<Reminder[]> {
  let query = supabase
    .from('reminders')
    .select('*')
    .eq('user_id', userId)
    .order('is_completed', { ascending: true })
    .order('due_date', { ascending: true })
  if (applicationId) {
    query = query.eq('application_id', applicationId)
  }
  const { data, error } = await query
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as Reminder[]
}

export async function createReminder(
  userId: string,
  payload: Omit<Reminder, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<Reminder> {
  const { data, error } = await supabase
    .from('reminders')
    .insert({ ...payload, user_id: userId })
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Reminder
}

export async function updateReminder(
  id: string,
  userId: string,
  updates: Partial<Omit<Reminder, 'id' | 'user_id' | 'created_at' | 'updated_at'>>
): Promise<Reminder> {
  const { data, error } = await supabase
    .from('reminders')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) throw new Error(getErrorMessage(error))
  return data as Reminder
}

export async function deleteReminder(id: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('reminders')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
  if (error) throw new Error(getErrorMessage(error))
}

export async function fetchDocuments(
  userId: string,
  applicationId?: string
): Promise<DocumentRecord[]> {
  let query = supabase
    .from('documents')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (applicationId) {
    query = query.eq('application_id', applicationId)
  }
  const { data, error } = await query
  if (error) throw new Error(getErrorMessage(error))
  return (data || []) as DocumentRecord[]
}

export async function uploadDocument(
  userId: string,
  file: File,
  documentCategory: string,
  applicationId: string | null,
  notes: string
): Promise<DocumentRecord> {
  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const storagePath = `${userId}/${Date.now()}_${cleanName}`

  const { error: uploadError } = await supabase.storage
    .from('careertrack-documents')
    .upload(storagePath, file, { upsert: false })

  if (uploadError) throw new Error(getErrorMessage(uploadError))

  const { data, error } = await supabase
    .from('documents')
    .insert({
      user_id: userId,
      application_id: applicationId,
      file_name: file.name,
      file_type: file.type || 'application/octet-stream',
      document_category: documentCategory,
      storage_path: storagePath,
      file_size: file.size,
      notes,
    })
    .select()
    .single()

  if (error) throw new Error(getErrorMessage(error))
  return data as DocumentRecord
}

export async function getDocumentDownloadUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('careertrack-documents')
    .createSignedUrl(storagePath, 300)
  if (error) throw new Error(getErrorMessage(error))
  return data.signedUrl
}

export async function deleteDocument(doc: DocumentRecord, userId: string): Promise<void> {
  await supabase.storage.from('careertrack-documents').remove([doc.storage_path])
  const { error } = await supabase
    .from('documents')
    .delete()
    .eq('id', doc.id)
    .eq('user_id', userId)
  if (error) throw new Error(getErrorMessage(error))
}
