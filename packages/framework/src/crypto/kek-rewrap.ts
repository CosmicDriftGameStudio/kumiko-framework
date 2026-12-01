// KEK sources for moving subject keys between two deployments. Each side is an
// env under the standard names (plaintext KEK, or KMS key id + token + KEK
// ciphertext) and resolves through the same code the boot uses, so no second
// KEK-fetching implementation exists. Resolved plaintext stays in this process.

import { decodeBlindIndexKey } from "./blind-index.ts";
import {
  encryptWithKeyManager,
  type KekSourceEnv,
  type KeyManagerKey,
  resolvePlatformKeks,
} from "./kek-source.ts";
import { assertPreviousOlderThanActive, parseKekVersion } from "./kek-version.ts";

const SIDE_ENV_NAMES = [
  "PLATFORM_KEK",
  "PLATFORM_KEK_CIPHERTEXT",
  "PLATFORM_KEK_VERSION",
  "PLATFORM_KEK_PREVIOUS",
  "PLATFORM_KEK_PREVIOUS_CIPHERTEXT",
  "PLATFORM_KEK_PREVIOUS_VERSION",
  "PLATFORM_KEK_KMS_KEY_ID",
  "PLATFORM_KEK_KMS_TOKEN",
  "PLATFORM_KEK_KMS_REGION",
  "KUMIKO_BLIND_INDEX_KEY",
  "KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT",
] as const;

export type KekSideSource = {
  /** Standard env names; use `sideEnvFrom` to lift a prefixed process env. */
  readonly env: KekSourceEnv;
  readonly fetch?: typeof globalThis.fetch;
};

/** Picks the names of one side out of a shared env: prefix "" is the target
 *  side, `SOURCE_` the source side. The result carries standard names only. */
export function sideEnvFrom(env: KekSourceEnv, prefix: string): KekSourceEnv {
  const side: Record<string, string | undefined> = {};
  for (const name of SIDE_ENV_NAMES) side[name] = env[`${prefix}${name}`];
  return side;
}

export type ResolvedKekSide = {
  readonly activeKek: string;
  readonly activeVersion: number;
  /** Older generations by version, empty outside a rotation window. */
  readonly previousKeks: Readonly<Record<number, string>>;
};

export type RewrapSideLabel = "source" | "target";

// Both sides use the same standard env names, so a bare message cannot tell the operator which
// side to fix. Messages here carry env names and versions only, never key material.
function sideError(label: RewrapSideLabel, error: unknown): Error {
  return new Error(`${label} side: ${error instanceof Error ? error.message : String(error)}`);
}

function onSide<T>(label: RewrapSideLabel, resolve: () => T): T {
  try {
    return resolve();
  } catch (error) {
    throw sideError(label, error);
  }
}

// A KEK present as plaintext and as ciphertext lets the plaintext win silently; in a rewrap that
// can re-wrap every key under a stale KEK while the run reports success.
function assertSingleSourcePerSlot(env: KekSourceEnv): void {
  for (const slot of ["PLATFORM_KEK", "PLATFORM_KEK_PREVIOUS"] as const) {
    if (env[slot] && env[`${slot}_CIPHERTEXT`]) {
      throw new Error(`${slot} and ${slot}_CIPHERTEXT are both set; set exactly one.`);
    }
  }
}

export async function resolveKekSide(
  side: KekSideSource,
  label: RewrapSideLabel,
): Promise<ResolvedKekSide> {
  onSide(label, () => assertSingleSourcePerSlot(side.env));
  const resolved = await resolvePlatformKeks(side.env, {
    slots: ["PLATFORM_KEK", "PLATFORM_KEK_PREVIOUS"],
    ...(side.fetch ? { fetch: side.fetch } : {}),
    log: () => undefined,
  }).catch((error: unknown) => {
    throw sideError(label, error);
  });
  return onSide(label, () => {
    if (!resolved.PLATFORM_KEK) {
      throw new Error(
        "No KEK configured: set PLATFORM_KEK or PLATFORM_KEK_CIPHERTEXT with KMS wiring.",
      );
    }
    const activeVersionRaw = resolved["PLATFORM_KEK_VERSION"];
    const activeVersion = activeVersionRaw
      ? parseKekVersion(activeVersionRaw, "PLATFORM_KEK_VERSION")
      : 1;
    const previousVersionRaw = resolved["PLATFORM_KEK_PREVIOUS_VERSION"];
    if (Boolean(previousVersionRaw) !== Boolean(resolved.PLATFORM_KEK_PREVIOUS)) {
      throw new Error(
        "PLATFORM_KEK_PREVIOUS and PLATFORM_KEK_PREVIOUS_VERSION must be set together.",
      );
    }
    const previousKeks: Record<number, string> = {};
    if (resolved.PLATFORM_KEK_PREVIOUS && previousVersionRaw) {
      const previousVersion = parseKekVersion(previousVersionRaw, "PLATFORM_KEK_PREVIOUS_VERSION");
      assertPreviousOlderThanActive(previousVersion, activeVersion);
      previousKeks[previousVersion] = resolved.PLATFORM_KEK_PREVIOUS;
    }
    return { activeKek: resolved.PLATFORM_KEK, activeVersion, previousKeks };
  });
}

/** Decrypts the source blind-index key and re-encrypts it under the target
 *  KMS key. Returns only the new ciphertext. */
export async function rewrapBlindIndexKey(options: {
  readonly source: KekSideSource;
  readonly target: KekSideSource;
}): Promise<string> {
  const { source, target } = options;
  const resolved = await resolvePlatformKeks(source.env, {
    slots: ["KUMIKO_BLIND_INDEX_KEY"],
    ...(source.fetch ? { fetch: source.fetch } : {}),
    log: () => undefined,
  });
  const plaintext = resolved.KUMIKO_BLIND_INDEX_KEY;
  if (!plaintext) {
    throw new Error(
      "No source blind-index key: set SOURCE_KUMIKO_BLIND_INDEX_KEY or SOURCE_KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT.",
    );
  }
  const keyId = target.env.PLATFORM_KEK_KMS_KEY_ID;
  const token = target.env.PLATFORM_KEK_KMS_TOKEN;
  if (!keyId || !token) {
    throw new Error(
      "Target KMS wiring missing: PLATFORM_KEK_KMS_KEY_ID and PLATFORM_KEK_KMS_TOKEN.",
    );
  }
  decodeBlindIndexKey(plaintext);
  const key: KeyManagerKey = { keyId, token, region: target.env.PLATFORM_KEK_KMS_REGION };
  return await encryptWithKeyManager(plaintext, key, target.fetch ? { fetch: target.fetch } : {});
}
