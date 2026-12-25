import { isPublicIpv4 } from './networkPolicy.ts'

export function authorizeConnectAuthority(authority: string, allowedHosts: ReadonlySet<string>): string | null {
  const match = authority.match(/^([a-z\d.-]+):443$/i)
  if (!match) return null
  const host = match[1].toLowerCase()
  if (
    host.endsWith('.')
    || !/^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))+$/.test(host)
    || !allowedHosts.has(host)
  ) return null
  return host
}

export function selectPublicIpv4Address(addresses: string[]): string {
  if (!addresses.length || addresses.some((address) => !isPublicIpv4(address))) {
    throw new Error('Host resolved to a non-public IPv4 address.')
  }
  return addresses[0]
}
