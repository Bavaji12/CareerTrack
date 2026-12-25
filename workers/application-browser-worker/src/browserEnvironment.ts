const SAFE_BROWSER_ENVIRONMENT_KEYS = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'LD_LIBRARY_PATH',
  'FONTCONFIG_PATH',
  'FONTCONFIG_FILE',
  'XDG_RUNTIME_DIR',
] as const

export function createBrowserEnvironment(
  source: Record<string, string | undefined>,
  temporaryDirectory: string,
): Record<string, string> {
  const environment: Record<string, string> = {}
  for (const key of SAFE_BROWSER_ENVIRONMENT_KEYS) {
    const value = source[key]
    if (value) environment[key] = value
  }
  environment.HOME ||= temporaryDirectory
  environment.TMPDIR = temporaryDirectory
  environment.TMP = temporaryDirectory
  environment.TEMP = temporaryDirectory
  return environment
}
