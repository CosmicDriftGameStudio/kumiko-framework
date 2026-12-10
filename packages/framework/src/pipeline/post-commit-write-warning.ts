export const MAX_TRACKED_POST_COMMIT_WRITE_PAIRS = 1000;

// Once per (handler, target): a hot post-commit handler would otherwise log on every call.
// The set is bounded: handler and target names are registry-fixed, but the cap keeps a
// pathological dynamic target from growing it without limit; a full set restarts the warnings.
export function createPostCommitWriteWarnGate(
  maxTracked: number = MAX_TRACKED_POST_COMMIT_WRITE_PAIRS,
): (handlerType: string, targetType: string) => boolean {
  const warned = new Set<string>();
  return (handlerType, targetType) => {
    const key = `${handlerType}\u0000${targetType}`;
    if (warned.has(key)) return false;
    if (warned.size >= maxTracked) warned.clear();
    warned.add(key);
    return true;
  };
}
