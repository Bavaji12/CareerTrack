import assert from 'node:assert/strict'
import test from 'node:test'
import { getBrowserLaunchArgs } from '../src/browserLaunchArgs.ts'

test('Chromium uses the approved proxy and disables HTTP/2 and QUIC connection reuse', () => {
  const args = getBrowserLaunchArgs()
  assert.ok(args.includes('--proxy-bypass-list=<-loopback>'))
  assert.ok(args.includes('--disable-http2'))
  assert.ok(args.includes('--disable-quic'))
})
