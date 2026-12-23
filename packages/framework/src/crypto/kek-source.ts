// Resolves a caller-named set of secret slots from a Key Manager ciphertext
// when no plaintext is set, so they need not sit in the pod env in the clear.
// A slot's plaintext always wins over its ciphertext sibling, with no request
// made at all. Any `*_CIPHERTEXT` in the env that names no requested slot is
// ignored — a foreign ciphertext must never fail boot.

import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { createFallbackLogger } from "../logging/utils.ts";

const kekLog = createFallbackLogger("kumiko:kek");

const SCALEWAY_KEY_MANAGER_API_VERSION = "v1alpha1";
const DEFAULT_REGION = "fr-par";
const DECRYPT_TIMEOUT_MS = 5_000;
const RETRY_DELAYS_MS = [200, 800];

export type KekSourceEnv = {
  readonly PLATFORM_KEK?: string | undefined;
  readonly PLATFORM_KEK_CIPHERTEXT?: string | undefined;
  readonly PLATFORM_KEK_PREVIOUS?: string | undefined;
  readonly PLATFORM_KEK_PREVIOUS_CIPHERTEXT?: string | undefined;
  readonly PLATFORM_KEK_PREVIOUS_VERSION?: string | undefined;
  readonly PLATFORM_KEK_KMS_KEY_ID?: string | undefined;
  readonly PLATFORM_KEK_KMS_TOKEN?: string | undefined;
  readonly PLATFORM_KEK_KMS_REGION?: string | undefined;
  readonly KUMIKO_BLIND_INDEX_KEY?: string | undefined;
  readonly KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT?: string | undefined;
  readonly [key: string]: string | undefined;
};

export type KekSourceOptions = {
  readonly fetch?: typeof globalThis.fetch;
  readonly logPrefix?: string;
  /** Where the boot line naming the KEK source goes. Defaults to the process logger, or `console.info` before one is wired. */
  readonly log?: (message: string) => void;
  /** Env names to resolve, e.g. `kmsSlotsOf(schema)`. */
  readonly slots: readonly string[];
};

function isRetryableStatus(status: number): boolean {
  return status >= 500;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

type KeyManagerCall = {
  readonly action: "decrypt" | "encrypt";
  readonly requestBody: Readonly<Record<string, string>>;
  readonly resultField: "plaintext" | "ciphertext";
  readonly keyId: string;
  readonly token: string;
  readonly region: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly logPrefix: string | undefined;
};

// Scaleway's decrypt SLA is 99.5% — a bootpath that gives up on the first
// transient 5xx or timeout trades a rare retry for a routine boot failure.
// 4xx means the request itself is wrong (bad token, bad key id) and no
// amount of retrying fixes that, so it fails fast instead of stalling boot.
async function callKeyManager(call: KeyManagerCall): Promise<string> {
  const { action, requestBody, resultField, keyId, token, region, fetchImpl, logPrefix } = call;
  const url = `https://api.scaleway.com/key-manager/${SCALEWAY_KEY_MANAGER_API_VERSION}/regions/${region}/keys/${keyId}/${action}`;
  const prefix = logPrefix ? `${logPrefix} ` : "";
  const maxAttempts = RETRY_DELAYS_MS.length + 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: { "X-Auth-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(DECRYPT_TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt < maxAttempts) {
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 0);
        continue;
      }
      throw new Error(
        `${prefix}Key Manager ${action} failed for key ${keyId}: network error or timeout`,
        { cause: error },
      );
    }

    if (!response.ok) {
      if (isRetryableStatus(response.status) && attempt < maxAttempts) {
        await response.body?.cancel();
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 0);
        continue;
      }
      throw new Error(
        `${prefix}Key Manager ${action} failed for key ${keyId}: HTTP ${response.status}`,
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `${prefix}Key Manager ${action} for key ${keyId} returned an unparseable response`,
      );
    }
    const result = propertyOf(body, resultField);
    if (typeof result !== "string") {
      throw new Error(
        `${prefix}Key Manager ${action} for key ${keyId} returned no ${resultField} field`,
      );
    }
    return result;
  }
  throw new Error(`${prefix}Key Manager ${action} failed for key ${keyId}: retries exhausted`);
}

export type KeyManagerKey = {
  readonly keyId: string;
  readonly token: string;
  readonly region?: string | undefined;
};

/** Encrypts a secret under a Key Manager key, e.g. to move a blind-index key
 *  between deployments without its plaintext being stored anywhere. */
export async function encryptWithKeyManager(
  plaintext: string,
  key: KeyManagerKey,
  options: { readonly fetch?: typeof globalThis.fetch; readonly logPrefix?: string } = {},
): Promise<string> {
  return await callKeyManager({
    action: "encrypt",
    requestBody: { plaintext },
    resultField: "ciphertext",
    keyId: key.keyId,
    token: key.token,
    region: key.region ?? DEFAULT_REGION,
    fetchImpl: options.fetch ?? globalThis.fetch,
    logPrefix: options.logPrefix,
  });
}

type ResolvedSlot = {
  readonly value: string | undefined;
  // Never carries a key value, only its origin.
  readonly sourceLine: string | undefined;
};

// A leftover plaintext beside a ciphertext boots green while nothing was
// migrated, which is indistinguishable from a finished cutover unless the
// boot says which source won. The line is built from the path actually taken.
async function resolveSlot(
  name: string,
  env: KekSourceEnv,
  options: KekSourceOptions,
  fetchImpl: typeof globalThis.fetch,
): Promise<ResolvedSlot> {
  const plaintext = env[name];
  const ciphertext = env[`${name}_CIPHERTEXT`];
  if (plaintext) {
    return {
      value: plaintext,
      sourceLine: ciphertext
        ? `${name} source=plaintext-env (ciphertext present and ignored)`
        : `${name} source=plaintext-env`,
    };
  }
  if (!ciphertext) return { value: undefined, sourceLine: undefined };

  const keyId = env.PLATFORM_KEK_KMS_KEY_ID;
  const token = env.PLATFORM_KEK_KMS_TOKEN;
  if (!keyId || !token) {
    const prefix = options.logPrefix ? `${options.logPrefix} ` : "";
    throw new Error(
      `${prefix}${name}_CIPHERTEXT is set but PLATFORM_KEK_KMS_KEY_ID / PLATFORM_KEK_KMS_TOKEN are missing — a partial set means the KMS wiring is broken.`,
    );
  }
  const region = env.PLATFORM_KEK_KMS_REGION ?? DEFAULT_REGION;
  const value = await callKeyManager({
    action: "decrypt",
    requestBody: { ciphertext },
    resultField: "plaintext",
    keyId,
    token,
    region,
    fetchImpl,
    logPrefix: `${options.logPrefix ? `${options.logPrefix} ` : ""}${name}_CIPHERTEXT:`,
  });
  return {
    value,
    sourceLine: `${name} source=key-manager keyId=${keyId} region=${region}`,
  };
}

// Slots this module decrypted into an env it returned. A later pass over that
// env finds its own decrypt in the plaintext slot, which is no leftover.
// ponytail: tracked by object identity; a copied env reports plaintext-env again.
const slotsDecryptedInto = new WeakMap<KekSourceEnv, ReadonlySet<string>>();

// Each slot resolves independently so a rollback that clears one slot's
// plaintext (leaving its ciphertext/_VERSION behind or gone) never blocks
// another slot's fallback path — the trio check downstream still applies.
// Slots resolve in parallel: sequentially, a slow Key Manager would cost up to
// ~16 s per slot (3 x 5 s timeout + backoff) and could trip startup probes.
export async function resolvePlatformKeks(
  env: KekSourceEnv,
  options: KekSourceOptions,
): Promise<KekSourceEnv> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const prefix = options.logPrefix ? `${options.logPrefix} ` : "";

  const { slots } = options;
  // Misconfiguration must not cost a Key Manager round trip.
  if (
    slots.includes("PLATFORM_KEK_PREVIOUS") &&
    (env.PLATFORM_KEK_PREVIOUS || env.PLATFORM_KEK_PREVIOUS_CIPHERTEXT) &&
    !env.PLATFORM_KEK_PREVIOUS_VERSION
  ) {
    throw new Error(
      `${prefix}PLATFORM_KEK_PREVIOUS_VERSION must be set when PLATFORM_KEK_PREVIOUS is set.`,
    );
  }

  const results = await Promise.all(
    slots.map((name) => resolveSlot(name, env, options, fetchImpl)),
  );

  const log = options.log ?? ((message: string) => kekLog.info(message));
  const decryptedEarlier = slotsDecryptedInto.get(env);
  const resolved: Record<string, string | undefined> = {};
  slots.forEach((name, index) => {
    const result = results[index];
    // skip: slot without a resolved result stays unset
    if (!result) return;
    resolved[name] = result.value;
    if (result.sourceLine && !decryptedEarlier?.has(name)) log(`${prefix}${result.sourceLine}`);
  });

  const decryptedNow = slots.filter((name) => !env[name] && resolved[name] !== undefined);
  if (decryptedNow.length === 0) return env;

  const resolvedEnv = { ...env, ...resolved };
  slotsDecryptedInto.set(resolvedEnv, new Set([...(decryptedEarlier ?? []), ...decryptedNow]));
  return resolvedEnv;
}
