export function getBrowserLaunchArgs(): string[] {
  return [
    '--proxy-bypass-list=<-loopback>',
    '--disable-webrtc',
    '--disable-http2',
    '--disable-quic',
  ]
}
