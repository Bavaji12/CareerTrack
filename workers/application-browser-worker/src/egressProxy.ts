import { createServer as createHttpServer } from 'node:http'
import { connect, type Socket } from 'node:net'
import { resolve4 } from 'node:dns/promises'
import { parseAuthorizedApplicationSites } from '../../../supabase/functions/_shared/applicationExecution.ts'
import { authorizeConnectAuthority, selectPublicIpv4Address } from './egressProxyPolicy.ts'
import { assertTlsClientHelloMatchesHost, clientHelloRecordLength, parseTlsClientHelloServerName } from './tlsClientHello.ts'

const configuredSites = parseAuthorizedApplicationSites(process.env.APPLICATION_AUTOMATION_SITES_JSON)
const allowedHosts = new Set(configuredSites.map(({ host }) => host))
if (!allowedHosts.size) throw new Error('The egress proxy requires an explicit exact-host allowlist.')

const server = createHttpServer((_request, response) => {
  response.writeHead(405, { connection: 'close' })
  response.end()
})

server.on('connect', (request, client, head) => {
  void handleConnect(request.url || '', client as Socket, head).catch(() => {
    client.destroy()
  })
})

server.listen(3128, '0.0.0.0', () => {
  console.log(`Hostname-aware egress proxy listening for ${allowedHosts.size} exact host(s).`)
})

async function handleConnect(authority: string, client: import('node:net').Socket, head: Buffer) {
  const host = authorizeConnectAuthority(authority, allowedHosts)
  if (!host) {
    rejectConnect(client, 403, 'Destination hostname is not approved.')
    return
  }

  let address: string
  try {
    address = selectPublicIpv4Address(await resolve4(host))
  } catch {
    rejectConnect(client, 403, 'Approved host did not resolve exclusively to public IPv4 addresses.')
    return
  }

  client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
  const hello = await readClientHello(client, head)
  assertTlsClientHelloMatchesHost(hello, host)

  const upstream = connect({ host: address, port: 443 })
  upstream.setTimeout(60_000, () => upstream.destroy(new Error('Egress tunnel timed out.')))
  upstream.once('error', () => client.destroy())
  client.once('error', () => upstream.destroy())
  upstream.once('connect', () => {
    upstream.write(hello)
    client.pipe(upstream)
    upstream.pipe(client)
  })
}

function readClientHello(
  socket: import('node:net').Socket,
  initial: Buffer,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let data = initial
    const timer = setTimeout(() => finish(new Error('TLS ClientHello timed out.')), 5_000)
    socket.pause()

    const onData = (chunk: Buffer) => {
      data = Buffer.concat([data, chunk])
      if (data.length > 64 * 1024) {
        finish(new Error('TLS ClientHello exceeds the proxy limit.'))
        return
      }
      try {
        const recordLength = clientHelloRecordLength(data)
        if (recordLength === null || data.length < recordLength) return
        const serverName = parseTlsClientHelloServerName(data.subarray(0, recordLength))
        if (!serverName) return
        finish(undefined, data)
      } catch (error) {
        finish(error instanceof Error ? error : new Error('TLS ClientHello is invalid.'))
      }
    }

    const finish = (error?: Error, result?: Buffer) => {
      clearTimeout(timer)
      socket.pause()
      socket.off('data', onData)
      socket.off('error', onError)
      if (error) reject(error)
      else if (result) resolve(result)
      else reject(new Error('TLS ClientHello parsing failed.'))
    }
    const onError = (error: Error) => finish(error)
    socket.on('data', onData)
    socket.once('error', onError)
    socket.resume()
    if (data.length) onData(Buffer.alloc(0))
  })
}

function rejectConnect(socket: import('node:net').Socket, status: number, message: string) {
  socket.end(`HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Bad Gateway'}\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`)
}

process.on('SIGTERM', () => server.close())
process.on('SIGINT', () => server.close())
