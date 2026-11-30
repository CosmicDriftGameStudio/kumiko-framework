// Leaf module: imported by both kms-wiring and kek-rewrap, which sit on
// opposite sides of the pg-kms-adapter import and would otherwise form a cycle.

// Digits-only regex closes the Number() holes: "1e21" passes isInteger and
// stringifies back to "1e+21" as an object key, "0x10" -> 16, " 2 " trims,
// values past MAX_SAFE_INTEGER round. The raw value is never echoed: a KEK
// that slipped into a version slot must not reach a log.
export function parseKekVersion(raw: string, fieldName: string): number {
  const version = /^[0-9]+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error(`${fieldName} must be a positive integer.`);
  }
  return version;
}

/** Single source of the rotation-window rule: a previous KEK generation must be older than the active one. */
export function assertPreviousOlderThanActive(
  previousVersion: number,
  activeVersion: number,
): void {
  if (previousVersion >= activeVersion) {
    throw new Error(
      `previousKeks[${previousVersion}] must be older than the active kekVersion ${activeVersion}`,
    );
  }
}
