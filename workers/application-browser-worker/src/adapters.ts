import type { Page } from 'playwright'
import type { ApplicationExecutionProvider } from '../../../supabase/functions/_shared/applicationExecution.ts'
import {
  prepareCompanyApplicationForm,
  type FormAdapterResult,
  type PrepareFormInput,
} from './applicationFormAdapter.ts'

export interface ApplicationWorkflowAdapter {
  provider: ApplicationExecutionProvider
  prepare(input: PrepareFormInput): Promise<FormAdapterResult>
}

function unavailableAdapter(provider: Exclude<ApplicationExecutionProvider, 'company_careers'>): ApplicationWorkflowAdapter {
  return {
    provider,
    async prepare() {
      throw new Error(`${provider} has no documented, approved job-seeker application workflow configured.`)
    },
  }
}

const companyCareerAdapter: ApplicationWorkflowAdapter = {
  provider: 'company_careers',
  prepare(input) {
    return prepareCompanyApplicationForm(input)
  },
}

export const applicationWorkflowAdapters: Record<ApplicationExecutionProvider, ApplicationWorkflowAdapter> = {
  linkedin: unavailableAdapter('linkedin'),
  naukri: unavailableAdapter('naukri'),
  unstop: unavailableAdapter('unstop'),
  internshala: unavailableAdapter('internshala'),
  indeed: unavailableAdapter('indeed'),
  company_careers: companyCareerAdapter,
}

export async function detectProviderForm(
  provider: ApplicationExecutionProvider,
  page: Page,
  input: Omit<PrepareFormInput, 'page'>,
): Promise<FormAdapterResult> {
  const adapter = applicationWorkflowAdapters[provider]
  return adapter.prepare({ ...input, page })
}
