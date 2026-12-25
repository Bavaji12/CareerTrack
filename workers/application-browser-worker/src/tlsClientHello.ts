export function parseTlsClientHelloServerName(record: Buffer): string | null {
  if (record.length < 5) return null
  if (record[0] !== 0x16) throw new Error('Only TLS ClientHello traffic is allowed through the egress proxy.')
  const recordLength = record.readUInt16BE(3)
  if (recordLength > 16 * 1024) throw new Error('TLS record exceeds the proxy limit.')
  if (record.length < 5 + recordLength) return null

  const handshake = record.subarray(5, 5 + recordLength)
  if (handshake[0] !== 0x01) throw new Error('The first TLS handshake message must be ClientHello.')
  const handshakeLength = handshake.readUIntBE(1, 3)
  if (handshakeLength + 4 > handshake.length) {
    throw new Error('Fragmented TLS ClientHello messages are not supported.')
  }

  let offset = 4 + 2 + 32
  const sessionIdLength = handshake[offset]
  if (sessionIdLength === undefined) throw new Error('Malformed TLS ClientHello.')
  offset += 1 + sessionIdLength
  const cipherLength = handshake.readUInt16BE(offset)
  offset += 2 + cipherLength
  const compressionLength = handshake[offset]
  if (compressionLength === undefined) throw new Error('Malformed TLS ClientHello.')
  offset += 1 + compressionLength
  const extensionsLength = handshake.readUInt16BE(offset)
  offset += 2
  const extensionsEnd = offset + extensionsLength
  if (extensionsEnd > handshake.length) throw new Error('Malformed TLS extensions.')
  let serverName: string | null = null

  while (offset + 4 <= extensionsEnd) {
    const type = handshake.readUInt16BE(offset)
    const length = handshake.readUInt16BE(offset + 2)
    offset += 4
    const end = offset + length
    if (end > extensionsEnd) throw new Error('Malformed TLS extension.')
    if (type === 0xfe0d) {
      throw new Error('Encrypted ClientHello is not permitted through the hostname-bound proxy.')
    }
    if (type === 16) {
      if (length < 2) throw new Error('Malformed ALPN extension.')
      const protocolsLength = handshake.readUInt16BE(offset)
      let protocolOffset = offset + 2
      const protocolsEnd = protocolOffset + protocolsLength
      if (protocolsLength === 0 || protocolsEnd !== end) throw new Error('Malformed ALPN protocol list.')
      while (protocolOffset < protocolsEnd) {
        const protocolLength = handshake[protocolOffset]
        if (
          protocolLength === undefined
          || protocolLength === 0
          || protocolOffset + 1 + protocolLength > protocolsEnd
        ) {
          throw new Error('Malformed ALPN protocol.')
        }
        const protocol = handshake.subarray(
          protocolOffset + 1,
          protocolOffset + 1 + protocolLength,
        ).toString('ascii')
        if (protocol === 'h2') {
          throw new Error('HTTP/2 is not permitted through the hostname-bound proxy.')
        }
        protocolOffset += 1 + protocolLength
      }
    }
    if (type === 0) {
      if (length < 5) throw new Error('Malformed TLS server-name extension.')
      const namesLength = handshake.readUInt16BE(offset)
      let nameOffset = offset + 2
      const namesEnd = nameOffset + namesLength
      if (namesEnd !== end) throw new Error('Malformed TLS server-name list.')
      while (nameOffset + 3 <= namesEnd) {
        const nameType = handshake[nameOffset]
        const nameLength = handshake.readUInt16BE(nameOffset + 1)
        nameOffset += 3
        if (nameOffset + nameLength > namesEnd) throw new Error('Malformed TLS server name.')
        if (nameType === 0) {
          const name = handshake.subarray(nameOffset, nameOffset + nameLength).toString('ascii').toLowerCase()
          if (!name || !/^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))+$/.test(name)) {
            throw new Error('TLS server name is invalid.')
          }
          if (serverName) throw new Error('TLS ClientHello contains multiple DNS server names.')
          serverName = name
        }
        nameOffset += nameLength
      }
      if (nameOffset !== namesEnd) throw new Error('Malformed TLS server-name list.')
    }
    offset = end
  }
  if (offset !== extensionsEnd) throw new Error('Malformed TLS extensions.')
  if (!serverName) throw new Error('TLS ClientHello has no DNS server name.')
  return serverName
}

export function clientHelloRecordLength(record: Buffer): number | null {
  if (record.length < 5) return null
  return 5 + record.readUInt16BE(3)
}

export function assertTlsClientHelloMatchesHost(record: Buffer, authorizedHost: string): void {
  const serverName = parseTlsClientHelloServerName(record)
  if (!serverName || serverName !== authorizedHost.toLowerCase()) {
    throw new Error('TLS SNI does not match the authorized CONNECT hostname.')
  }
}
