import assert from 'node:assert/strict'
import test from 'node:test'
import { authorizeConnectAuthority, selectPublicIpv4Address } from '../src/egressProxyPolicy.ts'
import { assertTlsClientHelloMatchesHost, parseTlsClientHelloServerName } from '../src/tlsClientHello.ts'

function clientHello(serverName: string, extraExtensions: Buffer[] = []): Buffer {
  const name = Buffer.from(serverName)
  const nameEntry = Buffer.concat([Buffer.from([0]), u16(name.length), name])
  const serverNames = Buffer.concat([u16(nameEntry.length), nameEntry])
  const sniExtension = Buffer.concat([u16(0), u16(serverNames.length), serverNames])
  const extensionBlock = Buffer.concat([
    sniExtension,
    ...extraExtensions,
  ])
  const extensions = Buffer.concat([u16(extensionBlock.length), extensionBlock])
  const body = Buffer.concat([
    Buffer.from([3, 3]),
    Buffer.alloc(32),
    Buffer.from([0]),
    u16(2),
    Buffer.from([0x13, 0x01]),
    Buffer.from([1, 0]),
    extensions,
  ])
  const handshake = Buffer.concat([Buffer.from([1, 0, 0, body.length]), body])
  return Buffer.concat([Buffer.from([0x16, 3, 1]), u16(handshake.length), handshake])
}

function extension(type: number, data: Buffer): Buffer {
  return Buffer.concat([u16(type), u16(data.length), data])
}

function u16(value: number): Buffer {
  const result = Buffer.alloc(2)
  result.writeUInt16BE(value)
  return result
}

test('proxy allows only an exact configured DNS host over TLS port 443', () => {
  const hosts = new Set(['careers.example.com'])
  assert.equal(authorizeConnectAuthority('careers.example.com:443', hosts), 'careers.example.com')
  assert.equal(authorizeConnectAuthority('other.example.com:443', hosts), null)
  assert.equal(authorizeConnectAuthority('careers.example.com:80', hosts), null)
  assert.equal(authorizeConnectAuthority('127.0.0.1:443', hosts), null)
  assert.equal(authorizeConnectAuthority('careers.example.com.:443', hosts), null)
})

test('proxy rejects private, mixed, empty, and IPv6 DNS answers before opening a tunnel', () => {
  assert.equal(selectPublicIpv4Address(['1.1.1.1', '8.8.8.8']), '1.1.1.1')
  for (const addresses of [[], ['1.1.1.1', '127.0.0.1'], ['169.254.169.254'], ['::1']]) {
    assert.throws(() => selectPublicIpv4Address(addresses), /non-public IPv4/)
  }
})

test('proxy inspects TLS SNI and rejects unauthorized or missing names', () => {
  const allowedHello = clientHello('careers.example.com')
  assert.equal(parseTlsClientHelloServerName(allowedHello), 'careers.example.com')
  assert.equal(parseTlsClientHelloServerName(allowedHello.subarray(0, 12)), null)
  assert.doesNotThrow(() => assertTlsClientHelloMatchesHost(allowedHello, 'careers.example.com'))
  assert.throws(
    () => assertTlsClientHelloMatchesHost(clientHello('internal.example.test'), 'careers.example.com'),
    /SNI/,
  )
  assert.throws(
    () => parseTlsClientHelloServerName(Buffer.from('plain HTTP')),
    /Only TLS ClientHello/,
  )
})

test('proxy rejects encrypted hostnames and HTTP/2 ALPN before opening a tunnel', () => {
  const ech = extension(0xfe0d, Buffer.from([0, 0]))
  assert.throws(
    () => parseTlsClientHelloServerName(clientHello('careers.example.com', [ech])),
    /Encrypted ClientHello/,
  )

  const h2ProtocolList = Buffer.from([0, 3, 2, 0x68, 0x32])
  const alpn = extension(16, h2ProtocolList)
  assert.throws(
    () => parseTlsClientHelloServerName(clientHello('careers.example.com', [alpn])),
    /HTTP\/2/,
  )

  const http1ProtocolList = Buffer.from([0, 9, 8, ...Buffer.from('http/1.1')])
  const http1Alpn = extension(16, http1ProtocolList)
  assert.equal(
    parseTlsClientHelloServerName(clientHello('careers.example.com', [http1Alpn])),
    'careers.example.com',
  )
})
