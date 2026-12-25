import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isPermittedBrowserRequest,
  isPermittedRedirectTarget,
  isPublicIpv4,
} from '../src/networkPolicy.ts'

const site = {
  host: 'careers.example.com',
  provider: 'company_careers' as const,
  automation_permitted: true as const,
  submission_permitted: false,
  path_prefixes: ['/jobs'],
}

test('rejects private, loopback, link-local, metadata, reserved, and non-IPv4 DNS answers', () => {
  for (const address of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '192.88.99.1',
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::1',
  ]) {
    assert.equal(isPublicIpv4(address), false, address)
  }
  assert.equal(isPublicIpv4('1.1.1.1'), true)
})

test('blocks localhost, metadata, insecure URLs, unauthorized hosts, and out-of-scope navigations', () => {
  for (const candidate of [
    'http://careers.example.com/jobs/42',
    'https://careers.example.com:8443/jobs/42',
    'https://user:pass@careers.example.com/jobs/42',
    'https://localhost/jobs/42',
    'http://169.254.169.254/latest/meta-data/',
    'https://other.example.com/jobs/42',
    'https://careers.example.com/account/login',
  ]) {
    assert.equal(isPermittedBrowserRequest(candidate, site, true), false, candidate)
  }
  assert.equal(isPermittedBrowserRequest('https://careers.example.com/jobs/42', site, true), true)
  assert.equal(isPermittedBrowserRequest('https://careers.example.com/assets/app.js', site, false), true)
})

test('rejects cross-origin requests even if a browser could otherwise reuse an HTTP/2 connection', () => {
  for (const origin of [
    'https://apply.example.com/jobs/42',
    'https://careers.example.com.evil.test/jobs/42',
  ]) {
    assert.equal(isPermittedBrowserRequest(origin, site, true), false, origin)
    assert.equal(isPermittedBrowserRequest(origin, site, false), false, origin)
  }
})

test('blocks redirect-based bypasses and cloud metadata destinations', () => {
  assert.equal(isPermittedRedirectTarget(
    'https://careers.example.com/jobs/42',
    'https://careers.example.com/jobs/43',
    site,
  ), true)
  for (const candidate of [
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://169.254.169.254/metadata/instance',
    'http://127.0.0.1/',
    'https://careers.example.com.evil.test/jobs/42',
  ]) {
    assert.equal(isPermittedRedirectTarget(
      'https://careers.example.com/jobs/42',
      candidate,
      site,
    ), false)
  }
})
