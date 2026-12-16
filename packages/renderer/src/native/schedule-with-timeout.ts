/** Starts `run` after `ms` and returns the cancel. */
export function scheduleWithTimeout(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
}
