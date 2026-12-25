export type StorageArea = "local" | "session";

function areaOf(area: StorageArea): Storage {
  return area === "local" ? window.localStorage : window.sessionStorage;
}

// Access itself can throw (privacy modes, sandboxed frames), not just reads/writes.
export function readStoredString(area: StorageArea, key: string): string | null {
  try {
    return areaOf(area).getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredString(area: StorageArea, key: string, value: string): void {
  try {
    areaOf(area).setItem(key, value);
  } catch {
    // Not remembered; the in-memory state stays authoritative.
  }
}
