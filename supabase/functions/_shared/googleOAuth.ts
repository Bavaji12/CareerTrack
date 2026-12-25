export interface EncryptedToken {
  ciphertext: string
  iv: string
}

export function createOpaqueState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return base64UrlEncode(bytes)
}

export async function hashOpaqueState(state: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function encryptOAuthToken(token: string): Promise<EncryptedToken> {
  const key = await getEncryptionKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    new TextEncoder().encode(token),
  )
  return { ciphertext: base64Encode(new Uint8Array(ciphertext)), iv: base64Encode(iv) }
}

export async function decryptOAuthToken(ciphertext: string, iv: string): Promise<string> {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(base64Decode(iv)) },
    await getEncryptionKey(),
    toArrayBuffer(base64Decode(ciphertext)),
  )
  return new TextDecoder().decode(plaintext)
}

export async function validateOAuthEncryptionKey(): Promise<void> {
  await getEncryptionKey()
}

export function getGoogleOAuthConfig() {
  const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')
  const redirectUrl = Deno.env.get('GOOGLE_OAUTH_REDIRECT_URL')
  if (!clientId || !clientSecret || !redirectUrl) {
    throw new Error('Google OAuth client, secret, and exact callback URL must be configured.')
  }
  const redirect = new URL(redirectUrl)
  if (redirect.protocol !== 'https:' && !(redirect.protocol === 'http:' && redirect.hostname === 'localhost')) {
    throw new Error('Google OAuth callback URL must use HTTPS.')
  }
  return { clientId, clientSecret, redirectUrl }
}

export function getAppRedirectUrl(status: string): string {
  const configured = Deno.env.get('APP_BASE_URL')
  if (!configured) throw new Error('APP_BASE_URL is not configured.')
  const baseUrl = new URL(configured)
  if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && baseUrl.hostname === 'localhost')) {
    throw new Error('APP_BASE_URL must use HTTPS.')
  }
  baseUrl.pathname = '/connected-accounts'
  baseUrl.search = ''
  baseUrl.hash = ''
  baseUrl.searchParams.set('gmail', status)
  return baseUrl.toString()
}

async function getEncryptionKey(): Promise<CryptoKey> {
  const encodedKey = Deno.env.get('OAUTH_TOKEN_ENCRYPTION_KEY')
  if (!encodedKey) throw new Error('OAUTH_TOKEN_ENCRYPTION_KEY is not configured.')
  const bytes = base64Decode(encodedKey)
  if (bytes.length !== 32) throw new Error('OAUTH_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.')
  return crypto.subtle.importKey('raw', toArrayBuffer(bytes), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

function base64Encode(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
  return btoa(binary)
}

function base64Decode(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}
