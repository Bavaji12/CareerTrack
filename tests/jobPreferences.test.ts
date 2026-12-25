import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesJobPreferences } from '../supabase/functions/_shared/jobPreferences.ts'

test('accepts a job matching saved locations, title, type, mode, and skills', () => {
  assert.equal(matchesJobPreferences({
    title: 'Frontend Engineer',
    company: 'Acme',
    location: 'Bengaluru',
    work_mode: 'On-site',
    job_type: 'Full-Time',
    required_skills: ['React', 'TypeScript'],
  }, {
    preferred_locations: ['Bengaluru'],
    preferred_companies: ['Acme'],
    job_titles: ['Frontend'],
    preferred_categories: ['Engineer'],
    employment_types: ['Full-Time'],
    work_modes: ['Onsite'],
    preferred_skills: ['React'],
  }), true)
})

test('rejects a job excluded by a non-empty location preference', () => {
  assert.equal(matchesJobPreferences({
    title: 'Frontend Engineer',
    company: 'Acme',
    location: 'Pune',
    work_mode: 'Remote',
    job_type: 'Full-Time',
    required_skills: ['React'],
  }, {
    preferred_locations: ['Bengaluru'],
  }), false)
})

test('does not reject jobs for empty optional preference lists', () => {
  assert.equal(matchesJobPreferences({
    title: 'Engineer',
    location: '',
    work_mode: '',
    job_type: '',
    required_skills: [],
  }, {
    preferred_locations: [],
    work_modes: [],
    preferred_skills: [],
  }), true)
})

test('keeps feed postings with unknown optional fields for later human review', () => {
  assert.equal(matchesJobPreferences({
    title: 'Graduate Engineer',
    company: 'Acme',
    location: '',
    work_mode: '',
    job_type: '',
    required_skills: [],
  }, {
    preferred_locations: ['Bengaluru'],
    work_modes: ['Remote'],
    employment_types: ['Full-Time'],
    preferred_skills: ['TypeScript'],
  }), true)
})
