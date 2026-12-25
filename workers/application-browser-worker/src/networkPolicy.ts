import { isIPv4 } from 'node:net'
import {
  isApplicationPathAllowed,
  type AuthorizedApplicationSite,
} from '../../../supabase/functions/_shared/applicationExecution.ts'

const blockedIpv4Networks: Array<[number, number]> = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
]

export function isPublicIpv4(address: string): boolean {
  if (!isIPv4(address)) return false
  const octets = address.split('.').map(Number)
  const value = octets.reduce((result, octet) => (result * 256) + octet, 0)
  return !blockedIpv4Networks.some(([network, prefix]) => {
    const mask = (0xffffffff << (32 - prefix)) >>> 0
    return (value & mask) >>> 0 === (network & mask) >>> 0
  })
}

export function isPermittedBrowserRequest(
  candidate: string,
  site: AuthorizedApplicationSite,
  isNavigation: boolean,
): boolean {
  try {
    const url = new URL(candidate)
    return url.protocol === 'https:'
      && url.hostname.toLowerCase() === site.host
      && !url.username
      && !url.password
      && !url.port
      && (!isNavigation || isApplicationPathAllowed(url.pathname, site))
  } catch {
    return false
  }
}

export function isPermittedRedirectTarget(
  sourceUrl: string,
  redirectUrl: string,
  site: AuthorizedApplicationSite,
): boolean {
  try {
    const source = new URL(sourceUrl)
    const redirect = new URL(redirectUrl, source)
    return isPermittedBrowserRequest(redirect.toString(), site, true)
  } catch {
    return false
  }
}
