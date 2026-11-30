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

export async function resolveKekSide(side: KekSideSource): Promise<ResolvedKekSide> {
  const resolved = await resolvePlatformKeks(side.env, {
    slots: ["PLATFORM_KEK", "PLATFORM_KEK_PREVIOUS"],
    ...(side.fetch ? { fetch: side.fetch } : {}),
    log: () => undefined,
  });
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
