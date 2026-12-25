import type { Locator, Page } from 'playwright'
import {
  detectHumanVerification,
  evaluateApplicationForm,
  verifySubmissionConfirmation,
  type FormFieldDescriptor,
  type VerifiedApplicationProfile,
} from '../../../supabase/functions/_shared/applicationExecution.ts'

export interface FormAdapterResult {
  status: 'prepared' | 'awaiting_user_action' | 'submitted' | 'verification_unknown'
  confirmationVerified: boolean
  formFields: Array<{ id: string; label: string; required: boolean; mapped: boolean }>
  unansweredFields: Array<{ fieldId: string; label: string; required: boolean }>
  confirmationReference: string
  detail: string
}

export interface PrepareFormInput {
  page: Page
  profile: VerifiedApplicationProfile
  resumePath: string | null
  action: 'prepare' | 'submit'
  userApprovedAt: string | null
  onSubmitStarted?: () => void | Promise<void>
}

export async function prepareCompanyApplicationForm(input: PrepareFormInput): Promise<FormAdapterResult> {
  const { page, profile, resumePath, action, userApprovedAt, onSubmitStarted } = input
  const pageText = await page.locator('body').innerText({ timeout: 5_000 })
  const challenge = detectHumanVerification(pageText, page.url())
  const challengeFrame = await page.locator(
    'iframe[src*="captcha" i], [data-sitekey], [id*="captcha" i], [class*="captcha" i]',
  ).count()
  if (challenge || challengeFrame > 0) {
    return pausedResult(challenge || 'A CAPTCHA or security challenge is present.')
  }
  if (action === 'submit' && /\b(already applied|already submitted|application previously received)\b/i.test(pageText)) {
    return pausedResult('The page suggests an application may already exist. Verify directly with the employer before taking further action.')
  }

  const forms = page.locator('form:visible')
  const formCount = await forms.count()
  if (formCount !== 1) {
    return pausedResult(formCount === 0
      ? 'No supported application form was detected on this page.'
      : 'Multiple forms were detected; the correct application form needs user review.')
  }
  const form = forms.first()
  const descriptors = await describeFormFields(form)
  const evaluation = evaluateApplicationForm(descriptors, profile, Boolean(resumePath))
  if (!evaluation.canSubmit) {
    return {
      status: 'awaiting_user_action',
      confirmationVerified: false,
      formFields: fieldSummary(descriptors, evaluation.mappings.map(({ fieldId }) => fieldId)),
      unansweredFields: evaluation.unanswered,
      confirmationReference: '',
      detail: evaluation.blockers.join(' '),
    }
  }

  try {
    for (const mapping of evaluation.mappings) {
      const control = form.locator(`[data-ct-application-field="${mapping.fieldId}"]`)
      if (mapping.kind === 'resume') {
        if (!resumePath) return pausedResult('The selected resume file is unavailable.')
        await control.setInputFiles(resumePath, { timeout: 5_000 })
        if (await control.evaluate((input) => (input as HTMLInputElement).files?.length !== 1)) {
          throw new Error('The selected resume did not remain attached to the form.')
        }
      } else {
        await control.fill(mapping.value || '', { timeout: 5_000 })
        if (await control.inputValue() !== (mapping.value || '')) {
          throw new Error('The form did not retain the verified profile value exactly.')
        }
      }
    }
  } catch {
    return pausedResult('A supported field could not be prepared. Review the form and continue manually.')
  }

  const fields = fieldSummary(descriptors, evaluation.mappings.map(({ fieldId }) => fieldId))
  if (action === 'prepare') {
    return {
      status: 'prepared',
      confirmationVerified: false,
      formFields: fields,
      unansweredFields: evaluation.unanswered,
      confirmationReference: '',
      detail: 'Verified profile fields and the selected resume were prepared. Review the listed unanswered fields before authorizing submission.',
    }
  }
  if (!userApprovedAt) {
    return pausedResult('A fresh user approval is required before submitting this application.')
  }

  const submitButtons = form.locator('button[type="submit"]:visible, input[type="submit"]:visible')
  if (await submitButtons.count() !== 1) {
    return pausedResult('The application form does not have exactly one identifiable submit button.')
  }
  try {
    await onSubmitStarted?.()
  } catch {
    return pausedResult('Submission was not authorized by the trusted worker. No submit action was started.')
  }
  try {
    await submitButtons.first().click({ timeout: 10_000 })
    await page.waitForTimeout(1_000)
  } catch {
    return {
      status: 'verification_unknown',
      confirmationVerified: false,
      formFields: fields,
      unansweredFields: evaluation.unanswered,
      confirmationReference: '',
      detail: 'The submit action may have reached the site, but confirmation could not be verified. Do not retry automatically.',
    }
  }

  const afterSubmit = await page.locator('body').innerText({ timeout: 5_000 })
  const verification = verifySubmissionConfirmation(afterSubmit, pageText)
  if (!verification.verified) {
    return {
      status: 'verification_unknown',
      confirmationVerified: false,
      formFields: fields,
      unansweredFields: evaluation.unanswered,
      confirmationReference: '',
      detail: 'The page did not show a recognized application confirmation. The task is held for manual verification and will not be retried.',
    }
  }
  return {
    status: 'submitted',
    confirmationVerified: verification.verified,
    formFields: fields,
    unansweredFields: evaluation.unanswered,
    confirmationReference: verification.reference,
    detail: 'The application confirmation was verified from the resulting page.',
  }
}

async function describeFormFields(form: Locator): Promise<FormFieldDescriptor[]> {
  const controls = form.locator('input, select, textarea')
  const fields: FormFieldDescriptor[] = []
  for (let index = 0; index < await controls.count(); index += 1) {
    const control = controls.nth(index)
    if (!await control.isVisible()) continue
    const descriptor = await control.evaluate((element, sequence) => {
      const input = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      const id = `field-${sequence}`
      input.setAttribute('data-ct-application-field', id)
      const labels = input.labels ? [...input.labels].map((label) => label.innerText).join(' ') : ''
      const wrappingLabel = input.closest('label')?.textContent || ''
      return {
        id,
        type: input instanceof HTMLSelectElement ? 'select-one' : (input.getAttribute('type') || input.tagName).toLowerCase(),
        label: (input.getAttribute('aria-label') || labels || wrappingLabel).trim().slice(0, 300),
        name: (input.getAttribute('name') || '').slice(0, 200),
        placeholder: (input.getAttribute('placeholder') || '').slice(0, 200),
        autocomplete: (input.getAttribute('autocomplete') || '').slice(0, 100),
        required: input.required,
        visible: true,
      }
    }, index)
    fields.push(descriptor)
  }
  return fields
}

function fieldSummary(
  descriptors: FormFieldDescriptor[],
  mappedIds: string[],
): FormAdapterResult['formFields'] {
  const mapped = new Set(mappedIds)
  return descriptors.map(({ id, label, required }) => ({
    id,
    label: label || id,
    required,
    mapped: mapped.has(id),
  }))
}

function pausedResult(detail: string): FormAdapterResult {
  return {
    status: 'awaiting_user_action',
    confirmationVerified: false,
    formFields: [],
    unansweredFields: [],
    confirmationReference: '',
    detail,
  }
}
