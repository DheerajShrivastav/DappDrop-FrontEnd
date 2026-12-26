/** A daily count from the environment. An unset or unreadable value means the default; 0 allows none. */
export function limitFromEnv(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const value = env[name]?.trim() ?? ''
  return /^\d+$/.test(value) ? Number(value) : fallback
}
