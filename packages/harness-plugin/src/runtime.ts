export type RuntimeModuleLoader = () => Record<string, unknown> | Promise<Record<string, unknown>>

export function provides(_specifier: string) {
  return false
}

export function ensurePluginRuntime() {
  return {}
}

export function createForeignPackageFilter(_rootsInput: Iterable<string> = []) {
  return /$a/
}
