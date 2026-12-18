// PII field encryption with per-subject DEKs (crypto-shredding).
// Same executor hook points as `encrypted: true`, but the key belongs to the
// erase subject — kms.eraseKey(subject) makes every value unreadable at once.
// Storage format is a sniffable string that fits existing text columns and
// names its subject inline, so decrypt needs no schema change and no resolver:
//   kumiko-pii:v2:<subjectKey>:<base64(iv|tag|ciphertext)>
// v2 GCM-binds the ciphertext to `subjectKey|field` as AAD — subject
// selects the DEK, field stops a cut-and-paste between two fields of the
// SAME subject (same DEK, so key selection alone can't catch that) from
// decrypting silently. v1 (no AAD) stays decrypt-only for older rows;
// every new write emits v2.
// v3 = v2 for jsonb fields: the plaintext is JSON.stringify(value) and decrypt
// JSON.parses it back, so a jsonb string/number/object round-trips by type.
// The version digit (not a suffix) keeps `kumiko-pii:v\d+:` leak guards and
// the `kumiko-pii:v%:` LIKE sweeps matching. The AAD carries a "json" tag so
// a v2<->v3 prefix swap fails GCM instead of silently changing the type.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EntityDefinition } from "../engine/types/fields.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import { assertIrreversibleOperationAllowed } from "../pipeline/irreversible-operation-gate.ts";
import {
  isLocalKeyKmsAdapter,
  KeyAlreadyExistsError,
  KeyErasedError,
  KeyNotFoundError,
  type KmsAdapter,
  type KmsContext,
  type LocalKeyKmsAdapter,
  PII_ERASED_SENTINEL,
  type SubjectDek,
  type SubjectId,
  subjectIdFromKey,
  subjectIdToKey,
} from "./kms-adapter.ts";
import { classifyKmsOutage, EncryptionUnavailableError } from "./kms-outage.ts";
import { PiiCiphertextCorruptError } from "./pii-ciphertext-corrupt.ts";
import {
  isPiiCiphertext,
  PII_CIPHERTEXT_PREFIX,
  PII_CIPHERTEXT_PREFIX_JSON,
  PII_CIPHERTEXT_PREFIX_V1,
} from "./pii-ciphertext-format.ts";
import { resolveSubjectForField } from "./subject-resolver.ts";

// Spec value (crypto-shredding.md) — renderers show it verbatim.
export { isPiiCiphertext, PII_CIPHERTEXT_PREFIX, PII_CIPHERTEXT_PREFIX_JSON, PII_ERASED_SENTINEL };

const DEK_LENGTH = 32;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

// A zod `max` counts UTF-16 units, each of which is at most 3 UTF-8 bytes (a surrogate pair is 2 units, 4 bytes).
const MAX_UTF8_BYTES_PER_UTF16_UNIT = 3;
// "tenant:<uuid>" / "user:<uuid>" are 43 / 41 chars; record keys carry a free-form entity name, so leave headroom.
const SUBJECT_KEY_MAX_LENGTH = 128;

/** Upper bound for the stored length of a PII value whose plaintext is at most `plaintextMax` characters. */
export function piiCiphertextMaxLengthFor(plaintextMax: number): number {
  const blobBytes = IV_LENGTH + AUTH_TAG_LENGTH + plaintextMax * MAX_UTF8_BYTES_PER_UTF16_UNIT;
  const base64Length = Math.ceil(blobBytes / 3) * 4;
  return PII_CIPHERTEXT_PREFIX_JSON.length + SUBJECT_KEY_MAX_LENGTH + 1 + base64Length;
}

function buildAad(subject: SubjectId, field: string, isJson: boolean): Buffer {
  return Buffer.from(`${subjectIdToKey(subject)}|${field}${isJson ? "|json" : ""}`, "utf8");
}

function encryptValue(
  subject: SubjectId,
  dek: SubjectDek,
  plaintext: string,
  field: string,
  isJson = false,
): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  cipher.setAAD(buildAad(subject, field, isJson));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const blob = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  const prefix = isJson ? PII_CIPHERTEXT_PREFIX_JSON : PII_CIPHERTEXT_PREFIX;
  return `${prefix}${subjectIdToKey(subject)}:${blob.toString("base64")}`;
}

interface ParsedCiphertext {
  readonly subject: SubjectId;
  readonly blob: Buffer;
  readonly hasAad: boolean;
  readonly isJson: boolean;
}

function parseCiphertext(value: string): ParsedCiphertext {
  const isJson = value.startsWith(PII_CIPHERTEXT_PREFIX_JSON);
  const hasAad = isJson || value.startsWith(PII_CIPHERTEXT_PREFIX);
  const prefix = isJson
    ? PII_CIPHERTEXT_PREFIX_JSON
    : hasAad
      ? PII_CIPHERTEXT_PREFIX
      : PII_CIPHERTEXT_PREFIX_V1;
  const rest = value.slice(prefix.length);
  // subjectKey itself contains ":" ("user:<id>") — base64 never does, so the
  // last ":" is always the key/blob separator.
  const sep = rest.lastIndexOf(":");
  if (sep === -1) throw new Error(`Malformed PII ciphertext (no subject/blob separator)`);
  return {
    subject: subjectIdFromKey(rest.slice(0, sep)),
    blob: Buffer.from(rest.slice(sep + 1), "base64"),
    hasAad,
    isJson,
  };
}

function decryptValue(
  dek: SubjectDek,
  blob: Buffer,
  subject: SubjectId,
  field: string,
  hasAad: boolean,
  isJson: boolean,
): string {
  // A wrong-sized DEK is a key-store fault, not a damaged ciphertext: scrub/export must not wipe intact values for it.
  if (dek.length !== DEK_LENGTH) {
    throw new EncryptionUnavailableError(
      new Error(`DEK has ${dek.length} bytes, expected ${DEK_LENGTH}`),
    );
  }
  try {
    const iv = blob.subarray(0, IV_LENGTH);
    const tag = blob.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = blob.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = createDecipheriv("aes-256-gcm", dek, iv);
    if (hasAad) decipher.setAAD(buildAad(subject, field, isJson));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (e) {
    throw new PiiCiphertextCorruptError(field, e instanceof Error ? e : undefined);
  }
}

function parseCiphertextOf(value: string, field: string): ParsedCiphertext {
  try {
    return parseCiphertext(value);
  } catch (e) {
    throw new PiiCiphertextCorruptError(field, e instanceof Error ? e : undefined);
  }
}

function parseDecryptedJson(plain: string, field: string): unknown {
  try {
    return JSON.parse(plain);
  } catch (e) {
    throw new PiiCiphertextCorruptError(field, e instanceof Error ? e : undefined);
  }
}

// First write to a PII field of a new subject creates the key implicitly
// (user-signup / tenant-create need no extra hook). The AlreadyExists catch
// covers the concurrent-first-write race; a tombstoned subject re-throws
// KeyErasedError from the final getKey — writes to a forgotten subject fail.
async function getOrCreateDek(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  ctx: KmsContext,
): Promise<SubjectDek> {
  try {
    return await kms.getKey(subject, ctx);
  } catch (e) {
    if (!(e instanceof KeyNotFoundError)) throw e;
  }
  try {
    await kms.createKey(subject, ctx);
  } catch (e) {
    if (!(e instanceof KeyAlreadyExistsError)) throw e;
  }
  return kms.getKey(subject, ctx);
}

// The subject a ciphertext is keyed under, read from its inline prefix without
// touching the KMS.
export function piiCiphertextSubject(value: string): SubjectId {
  return parseCiphertext(value).subject;
}

// Single-value encrypt for callers that resolve the subject themselves
// (event-pii catalog, backfill). Ciphertext/sentinel inputs pass through —
// idempotent like the field-map variant. `field` names the value's storage
// slot (payload field / config key) — part of the AAD, so it must match the
// `field` passed to decryptPiiValueForSubject for the same value.
export async function encryptPiiValueForSubject(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  value: string,
  kmsCtx: KmsContext,
  field: string,
): Promise<string> {
  if (isPiiCiphertext(value) || value === PII_ERASED_SENTINEL) return value;
  const dek = await getOrCreateDek(kms, subject, kmsCtx);
  return encryptValue(subject, dek, value, field);
}

// Event-payload variant for non-string values (jsonb-typed payload fields):
// same DEK path, but the self-describing v3 format so decrypt restores the type.
export async function encryptPiiJsonValueForSubject(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  value: unknown,
  kmsCtx: KmsContext,
  field: string,
): Promise<string> {
  const dek = await getOrCreateDek(kms, subject, kmsCtx);
  return encryptValue(subject, dek, serializeJsonbValue(field, value), field, true);
}

// Single-value decrypt for callers that don't have an entity/field-map to
// pass through decryptPiiFieldValues (config values). The subject lives
// inside the ciphertext itself, so no subject/scope resolution is needed
// on this side — only the encrypt direction has to pick one. `field` must
// match the one used at encrypt time (AAD) or decrypt fails loud.
export async function decryptPiiValueForSubject(
  kms: LocalKeyKmsAdapter,
  value: string,
  kmsCtx: KmsContext,
  field: string,
): Promise<string> {
  if (!isPiiCiphertext(value)) return value;
  const { subject, blob, hasAad, isJson } = parseCiphertextOf(value, field);
  if (isJson) {
    throw new Error(
      `PII field "${field}" holds a jsonb ciphertext — decrypt it via decryptPiiFieldValues`,
    );
  }
  try {
    return decryptValue(await kms.getKey(subject, kmsCtx), blob, subject, field, hasAad, false);
  } catch (e) {
    if (!(e instanceof KeyErasedError)) throw e;
    return PII_ERASED_SENTINEL;
  }
}

// One key lookup for the whole batch instead of one per value.
export async function encryptPiiValuesForSubject(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  values: readonly string[],
  kmsCtx: KmsContext,
  field: string,
): Promise<string[]> {
  const needsEncryption = (value: string): boolean =>
    !isPiiCiphertext(value) && value !== PII_ERASED_SENTINEL;
  if (!values.some(needsEncryption)) return [...values];
  const dek = await getOrCreateDek(kms, subject, kmsCtx);
  return values.map((value) =>
    needsEncryption(value) ? encryptValue(subject, dek, value, field) : value,
  );
}

// One key lookup per distinct subject; an erased subject yields the sentinel
// for its values, like decryptPiiValueForSubject.
export async function decryptPiiValues(
  kms: LocalKeyKmsAdapter,
  values: readonly string[],
  kmsCtx: KmsContext,
  field: string,
): Promise<string[]> {
  const parsedValues = values.map((value) => {
    if (!isPiiCiphertext(value)) return null;
    const parsed = parseCiphertextOf(value, field);
    if (parsed.isJson) {
      throw new Error(
        `PII field "${field}" holds a jsonb ciphertext — decrypt it via decryptPiiFieldValues`,
      );
    }
    return parsed;
  });
  const deks = new Map<string, SubjectDek | null>();
  for (const parsed of parsedValues) {
    if (parsed === null) continue;
    const key = subjectIdToKey(parsed.subject);
    if (deks.has(key)) continue;
    try {
      deks.set(key, await kms.getKey(parsed.subject, kmsCtx));
    } catch (e) {
      if (!(e instanceof KeyErasedError)) throw e;
      deks.set(key, null);
    }
  }
  return values.map((value, index) => {
    const parsed = parsedValues[index];
    if (parsed === null || parsed === undefined) return value;
    const dek = deks.get(subjectIdToKey(parsed.subject));
    if (dek === null || dek === undefined) return PII_ERASED_SENTINEL;
    return decryptValue(dek, parsed.blob, parsed.subject, field, parsed.hasAad, false);
  });
}

export const ErasedSubjectHandlings = { sentinel: "sentinel" } as const;
export type ErasedSubjectHandling =
  (typeof ErasedSubjectHandlings)[keyof typeof ErasedSubjectHandlings];

export interface EncryptPiiOptions {
  readonly onlyKeys?: Iterable<string>;
  // Write-time tenant for tenantOwned fields on rows without a tenantId column.
  readonly tenantId?: TenantId;
  // Row to resolve subjects from when `row` is a partial (update changes may
  // carry a pii field without its ownerField — the merged row still has it).
  readonly subjectSource?: Record<string, unknown>;
  // Canonical registry entity name — required to resolve recordOwned fields.
  readonly entityName: string;
  readonly ownerFallback?: Record<string, unknown>;
  // Erasure writes must not fail on a subject whose key is already gone: that
  // subject's values are written as the erased sentinel (per field), other
  // subjects encrypt normally. Default: KeyErasedError propagates.
  readonly onErasedSubject?: ErasedSubjectHandling;
}

// String fields stay strings (ciphertext is a string); non-string fields may
// turn into a ciphertext string (jsonb PII).
export type PiiEncryptedRow<TRow extends Record<string, unknown>> = {
  [K in keyof TRow]: TRow[K] extends string ? string : TRow[K] | string;
};

// Overload keeps the caller's keys; the implementation works on a plain record.
export async function encryptPiiFieldValues<TRow extends Record<string, unknown>>(
  row: TRow,
  entity: EntityDefinition,
  piiFields: readonly string[],
  kms: LocalKeyKmsAdapter,
  kmsCtx: KmsContext,
  opts: EncryptPiiOptions,
): Promise<PiiEncryptedRow<TRow>>;
export async function encryptPiiFieldValues(
  row: Record<string, unknown>,
  entity: EntityDefinition,
  piiFields: readonly string[],
  kms: LocalKeyKmsAdapter,
  kmsCtx: KmsContext,
  opts: EncryptPiiOptions,
): Promise<Record<string, unknown>> {
  if (piiFields.length === 0) return row;
  const only = opts.onlyKeys ? new Set(opts.onlyKeys) : null;
  const subjectSource = opts.subjectSource ?? row;
  const out = { ...row };
  for (const name of piiFields) {
    if (only && !only.has(name)) continue;
    if (!(name in out)) continue;
    const value = out[name];
    if (value === null || value === undefined) continue;
    // Re-encrypt paths (update previous, detail cache) may see values that
    // are already ciphertext or the erased sentinel — both stay as-is.
    if (isPiiCiphertext(value) || value === PII_ERASED_SENTINEL) continue;
    const isJsonbField = entity.fields[name]?.type === "jsonb";
    if (!isJsonbField && typeof value !== "string") {
      throw new Error(`PII field "${name}" must be a string, got ${typeof value}`);
    }
    const plaintext = isJsonbField ? serializeJsonbValue(name, value) : String(value);
    const subject = resolveSubjectForField(entity, name, subjectSource, {
      entityName: opts.entityName,
      ...(opts.tenantId !== undefined && { tenantId: opts.tenantId }),
      ...(opts.ownerFallback !== undefined && { ownerFallback: opts.ownerFallback }),
    });
    // skip: collectPiiSubjectFields only yields annotated fields — null is unreachable, kept as a type guard
    if (subject === null) continue;
    try {
      const dek = await getOrCreateDek(kms, subject, kmsCtx);
      out[name] = encryptValue(subject, dek, plaintext, name, isJsonbField);
    } catch (e) {
      if (
        !(e instanceof KeyErasedError) ||
        opts.onErasedSubject !== ErasedSubjectHandlings.sentinel
      )
        throw e;
      out[name] = PII_ERASED_SENTINEL;
    }
  }
  return out;
}

export function serializeJsonbValue(field: string, value: unknown): string {
  const json = JSON.stringify(value);
  // undefined/function/symbol serialize to undefined — never storable as jsonb
  if (json === undefined) throw new Error(`PII jsonb field "${field}" is not JSON-serializable`);
  return json;
}

export type SubjectKeyReader = Pick<LocalKeyKmsAdapter, "getKey">;

// For one read of many rows only: held any longer, a key erased on another pod would stay usable here.
export function readEachSubjectKeyOnce(kms: SubjectKeyReader): SubjectKeyReader {
  const lookups = new Map<string, Promise<SubjectDek>>();
  return {
    getKey(subject, kmsCtx) {
      const subjectKey = subjectIdToKey(subject);
      const shared = lookups.get(subjectKey);
      if (shared !== undefined) return shared;
      const lookup = kms.getKey(subject, kmsCtx);
      lookups.set(subjectKey, lookup);
      // An outage must not stick to the rows that follow; an erased key is a final answer.
      lookup.catch((error: unknown) => {
        if (!(error instanceof KeyErasedError)) lookups.delete(subjectKey);
      });
      return lookup;
    },
  };
}

// One key lookup per distinct subject per call; no cache across calls, KeyErased must hold across pods.
export async function decryptPiiFieldValues(
  row: Record<string, unknown>,
  piiFields: readonly string[],
  kms: SubjectKeyReader,
  kmsCtx: KmsContext,
): Promise<Record<string, unknown>> {
  if (piiFields.length === 0) return row;
  const out = { ...row };
  const deks = new Map<string, SubjectDek | null>();
  for (const name of piiFields) {
    const value = out[name];
    // Pre-engine plaintext rows pass through unchanged (mixed-state reads
    // work during rollout).
    if (!isPiiCiphertext(value)) continue;
    const { subject, blob, hasAad, isJson } = parseCiphertextOf(value, name);
    const subjectKey = subjectIdToKey(subject);
    if (!deks.has(subjectKey)) {
      try {
        deks.set(subjectKey, await kms.getKey(subject, kmsCtx));
      } catch (e) {
        // KeyNotFound deliberately propagates: ciphertext without a key row
        // means the key store is wrong (not shredded) — fail loud.
        if (!(e instanceof KeyErasedError)) throw e;
        deks.set(subjectKey, null);
      }
    }
    const key = deks.get(subjectKey);
    if (key === null || key === undefined) {
      out[name] = PII_ERASED_SENTINEL;
      continue;
    }
    const plain = decryptValue(key, blob, subject, name, hasAad, isJson);
    out[name] = isJson ? parseDecryptedJson(plain, name) : plain;
  }
  return out;
}

// Boot-injected app-wide subject KMS, mirroring configureEntityFieldEncryption:
// run{Prod,Dev}App call configurePiiSubjectKms once; executors resolve lazily.
// Absent adapter = engine off (pii fields stay plaintext, pre-phase-C
// behavior) — the hard boot gate arrives with the prod-grade PgKmsAdapter
// (phase E); until then no production deployment can satisfy it.
let injectedKms: LocalKeyKmsAdapter | undefined;

// Explicit delegation: adapters are class instances with prototype methods (no spread/Object.create).
function gateIrreversibleKmsErase(adapter: LocalKeyKmsAdapter): LocalKeyKmsAdapter {
  return {
    capabilities: adapter.capabilities,
    createKey: (subject, ctx) => classifyKmsOutage(() => adapter.createKey(subject, ctx)),
    getKey: (subject, ctx) => classifyKmsOutage(() => adapter.getKey(subject, ctx)),
    health: () => adapter.health(),
    eraseKey: async (subject, ctx) => {
      assertIrreversibleOperationAllowed("kms.eraseKey");
      await classifyKmsOutage(() => adapter.eraseKey(subject, ctx));
    },
  };
}

export function configurePiiSubjectKms(adapter: KmsAdapter | undefined): void {
  if (adapter !== undefined && !isLocalKeyKmsAdapter(adapter)) {
    throw new Error(
      "PII field encryption requires a local-key KMS adapter — remote-crypto " +
        "(Vault transit) support lands with the BYOK adapter.",
    );
  }
  injectedKms = adapter && gateIrreversibleKmsErase(adapter);
}

export function configuredPiiSubjectKms(): LocalKeyKmsAdapter | undefined {
  return injectedKms;
}

/** @internal test-only */
export function resetPiiSubjectKmsForTests(): void {
  injectedKms = undefined;
}
