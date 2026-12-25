export function requiresTrustedSubmissionAttestation(status: string): boolean {
  return status.trim().toLowerCase() === 'application submitted'
}

export function requiresManualApplicationConfirmation(status: string): boolean {
  return status.trim().toLowerCase() === 'applied'
}
