// The renderer has no logger; the browser console is the developer-facing
// channel. Resolved at call time (not bound at import) so tests can spy on
// console.* per test.

// No `typeof process` guard: bundlers inline `process.env.NODE_ENV` but leave the guard, which is
// always true in a browser. Without a process and without inlining the build counts as production.
export function isProductionBuild(): boolean {
  try {
    return process.env.NODE_ENV === "production";
  } catch {
    return true;
  }
}

export function rendererWarn(...args: unknown[]): void {
  // biome-ignore lint/suspicious/noConsole: renderer has no logger, the browser console is the developer-facing channel
  console.warn(...args);
}

export function rendererError(...args: unknown[]): void {
  // biome-ignore lint/suspicious/noConsole: renderer has no logger, the browser console is the developer-facing channel
  console.error(...args);
}

export function rendererDebug(...args: unknown[]): void {
  // biome-ignore lint/suspicious/noConsole: renderer has no logger, the browser console is the developer-facing channel
  console.debug(...args);
}
