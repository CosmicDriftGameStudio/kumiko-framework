import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { createDbConnection, type DbConnectionHandle } from "../db/connection.ts";
import { extractPgError, isUniqueViolation } from "../db/pg-error.ts";
import { type KekSideSource, resolveKekSide } from "./kek-rewrap.ts";
import { assertPreviousOlderThanActive } from "./kek-version.ts";
import {
  KeyAlreadyExistsError,
  KeyErasedError,
  KeyNotFoundError,
  type KmsContext,
  type KmsHealth,
  type LocalKeyKmsAdapter,
  type SubjectDek,
  type SubjectId,
  subjectIdToKey,
} from "./kms-adapter.ts";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

// Envelope layout [iv:12][tag:16][ct] — the platform KEK wraps each subject
// DEK at rest, so a subject-keys-DB dump alone reveals no key material.
function wrapDek(kek: Buffer, dek: Buffer): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", kek, iv);
  const ciphertext = Buffer.concat([cipher.update(dek), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function unwrapDek(kek: Buffer, wrapped: Uint8Array): SubjectDek {
  const envelope = Buffer.from(wrapped);
  const iv = envelope.subarray(0, IV_LENGTH);
  const tag = envelope.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ciphertext = envelope.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", kek, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function decodePlatformKek(base64: string): Buffer {
  const kek = Buffer.from(base64, "base64");
  if (kek.length !== 32) {
    throw new Error(
      `PgKmsAdapter: platformKek must decode to 32 bytes, got ${kek.length} — expected a base64-encoded AES-256 key (openssl rand -base64 32)`,
    );
  }
  return kek;
}

function decodeKeksByVersion(
  keks: Readonly<Record<number, string>>,
  assertVersion?: (version: number) => void,
): ReadonlyMap<number, Buffer> {
  return new Map(
    Object.entries(keks).map(([version, kek]) => {
      assertVersion?.(Number(version));
      return [Number(version), decodePlatformKek(kek)];
    }),
  );
}

// pg_advisory_xact_lock key for createSchema — serializes concurrent cold-start
// DDL across processes sharing one subject-keys DB.
const SCHEMA_ADVISORY_LOCK_KEY = 0x6b_6d_73_31; // 'kms1'

interface SubjectKeyRow {
  cipher_key: Uint8Array | null;
  kek_version: number;
  erased: boolean;
}

export interface PgKmsAdapterOptions {
  /** Connection string of the DEDICATED subject-keys cluster — never the app DB (its backup retention must stay shorter, see kms-adapter.md). */
  readonly databaseUrl: string;
  /** Base64-encoded 32-byte platform KEK (PLATFORM_KEK env var). */
  readonly platformKek: string;
  /** Version of `platformKek` as stored in kumiko_subject_keys.kek_version.
   *  Bump on rotation; new wraps carry this version. Default 1. */
  readonly kekVersion?: number;
  /** Older KEKs by version, kept ONLY during a rotation window so rows not
   *  yet re-wrapped stay readable. Drop after rewrapSubjectKeys reports the
   *  estate fully on the active version (runbook: kek-rotation.md). */
  readonly previousKeks?: Readonly<Record<number, string>>;
  readonly maxConnections?: number;
}

// Default production adapter: DEKs live in a separate Postgres cluster,
// KEK-wrapped at rest. Schema is created lazily on first use — the
// subject-keys cluster has no drizzle migration pipeline of its own.
export class PgKmsAdapter implements LocalKeyKmsAdapter {
  readonly capabilities = { mode: "local-key" } as const;

  private readonly connection: DbConnectionHandle;
  private readonly sql: DbConnectionHandle["client"];
  private readonly kek: Buffer;
  private readonly kekVersion: number;
  private readonly previousKeks: ReadonlyMap<number, Buffer>;
  private schemaReady: Promise<void> | undefined;

  constructor(options: PgKmsAdapterOptions) {
    this.kek = decodePlatformKek(options.platformKek);
    this.kekVersion = options.kekVersion ?? 1;
    this.previousKeks = decodeKeksByVersion(options.previousKeks ?? {}, (version) =>
      assertPreviousOlderThanActive(version, this.kekVersion),
    );
    this.connection = createDbConnection({
      url: options.databaseUrl,
      maxConnections: options.maxConnections ?? 4,
      rowLevelSecurity: "off", // key tables carry no tenant_id
    });
    this.sql = this.connection.client;
  }

  async createKey(subject: SubjectId, ctx: KmsContext): Promise<void> {
    await this.ensureSchema();
    const wrapped = wrapDek(this.kek, randomBytes(32));
    try {
      await this.sql`
        INSERT INTO kumiko_subject_keys (subject_id, cipher_key, kek_version, created_by)
        VALUES (${subjectIdToKey(subject)}, ${wrapped}, ${this.kekVersion}, ${ctx.userId ?? null})`;
    } catch (error) {
      if (isUniqueViolation(error)) throw new KeyAlreadyExistsError(subject);
      throw error;
    }
  }

  async getKey(subject: SubjectId, _ctx: KmsContext): Promise<SubjectDek> {
    await this.ensureSchema();
    const rows = await this.sql<SubjectKeyRow[]>`
      SELECT cipher_key, kek_version, (erased_at IS NOT NULL) AS erased
      FROM kumiko_subject_keys
      WHERE subject_id = ${subjectIdToKey(subject)}`;
    const row = rows[0];
    if (!row) throw new KeyNotFoundError(subject);
    if (row.erased || row.cipher_key === null) throw new KeyErasedError(subject);
    return unwrapDek(this.kekFor(row.kek_version, subject), row.cipher_key);
  }

  // Rows keep working mid-rotation: not-yet-rewrapped DEKs name their KEK
  // generation and unwrap with the matching previous key. A version with no
  // configured key is a hard config error — NOT a shredded subject.
  private kekFor(version: number, subject: SubjectId): Buffer {
    if (version === this.kekVersion) return this.kek;
    const previous = this.previousKeks.get(version);
    if (previous) return previous;
    const previousVersions = [...this.previousKeks.keys()].join(",");
    const alsoConfigured = previousVersions ? ` (+previous ${previousVersions})` : "";
    throw new Error(
      `PgKmsAdapter: subject ${subjectIdToKey(subject)} is wrapped with KEK version ${version} but only version ${this.kekVersion}${alsoConfigured} is configured — pass previousKeks during rotation (runbook: kek-rotation.md).`,
    );
  }

  async eraseKey(subject: SubjectId, ctx: KmsContext): Promise<void> {
    await this.ensureSchema();
    // Upsert: a never-keyed subject (pre-KMS plaintext) still gets a tombstone,
    // so a later createKey cannot mint a fresh key and re-encrypt the plaintext.
    // The erased_at IS NULL guard keeps repeat erases from overwriting the
    // original tombstone audit fields.
    await this.sql`
      INSERT INTO kumiko_subject_keys (subject_id, cipher_key, kek_version, erased_at, erased_by, erase_reason)
      VALUES (${subjectIdToKey(subject)}, NULL, ${this.kekVersion}, now(), ${ctx.userId ?? null}, ${ctx.eraseReason ?? null})
      ON CONFLICT (subject_id) DO UPDATE
      SET cipher_key = NULL,
          erased_at = now(),
          erased_by = EXCLUDED.erased_by,
          erase_reason = EXCLUDED.erase_reason
      WHERE kumiko_subject_keys.erased_at IS NULL`;
  }

  async health(): Promise<KmsHealth> {
    const start = Date.now();
    await this.ensureSchema();
    await this.sql`SELECT 1`;
    return { ok: true, latencyMs: Date.now() - start };
  }

  async close(): Promise<void> {
    await this.connection.close();
  }

  private ensureSchema(): Promise<void> {
    // A failed attempt resets the memo so a transient DB outage does not
    // poison the adapter for the rest of the process lifetime.
    this.schemaReady ??= this.createSchema().catch((error) => {
      this.schemaReady = undefined;
      throw error;
    });
    return this.schemaReady;
  }

  private async createSchema(): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${SCHEMA_ADVISORY_LOCK_KEY})`;
      await tx`
        CREATE TABLE IF NOT EXISTS kumiko_subject_keys (
          subject_id    TEXT        PRIMARY KEY,
          cipher_key    BYTEA,
          kek_version   INTEGER     NOT NULL DEFAULT 1,
          created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
          created_by    TEXT,
          erased_at     TIMESTAMPTZ,
          erased_by     TEXT,
          erase_reason  TEXT
        )`;
      await tx`
        CREATE INDEX IF NOT EXISTS kumiko_subject_keys_erased_idx
        ON kumiko_subject_keys (erased_at) WHERE erased_at IS NOT NULL`;
      await tx`
        CREATE INDEX IF NOT EXISTS kumiko_subject_keys_audit_idx
        ON kumiko_subject_keys (created_at, erased_at)`;
    });
  }
}

export function createPgKmsAdapter(options: PgKmsAdapterOptions): PgKmsAdapter {
  return new PgKmsAdapter(options);
}

export type RewrapKekPlaintext = {
  /** Older KEKs by version — every version still present in the table must be covered. */
  readonly fromKeks: Readonly<Record<number, string>>;
  /** The new active KEK and its version (previous active version + 1). */
  readonly toKek: string;
  readonly toKekVersion: number;
};

// Each side is a plaintext KEK or KMS wiring (see KekSideSource); the KEKs are
// resolved in-process and never leave it.
export type RewrapKekSources = {
  readonly fromSource: KekSideSource;
  readonly toSource: KekSideSource;
};

export type RewrapOptions = {
  readonly databaseUrl: string;
  readonly batchSize?: number;
  readonly dryRun?: boolean;
} & (RewrapKekPlaintext | RewrapKekSources);

type ResolvedRewrapKeks = RewrapKekPlaintext & {
  // Rows already on the target version are skipped by the main scan, so with two independent
  // sources they are probed once against the target KEK instead.
  readonly probeRowsOnTargetVersion: boolean;
};

function decodeKekOnSide(label: "source" | "target", base64: string): Buffer {
  try {
    return decodePlatformKek(base64);
  } catch (error) {
    throw new Error(`${label} side: ${errorMessageOf(error)}`);
  }
}

async function resolveRewrapKeks(options: RewrapOptions): Promise<ResolvedRewrapKeks> {
  if (!("fromSource" in options)) return { ...options, probeRowsOnTargetVersion: false };
  const [from, to] = await Promise.all([
    resolveKekSide(options.fromSource, "source"),
    resolveKekSide(options.toSource, "target"),
  ]);
  // Rows already on the target version are never selected, so equal versions
  // would report success while rewrapping nothing.
  if (from.activeVersion === to.activeVersion) {
    throw new Error(
      `Source and target KEK share version ${to.activeVersion}; give them distinct PLATFORM_KEK_VERSION values.`,
    );
  }
  // fromKeks is keyed by version: a previous slot equal to the target version
  // would unwrap rows the target filter skips.
  if (Object.keys(from.previousKeks).map(Number).includes(to.activeVersion)) {
    throw new Error(
      `Target KEK version ${to.activeVersion} is also a previous source version; give the target an unused PLATFORM_KEK_VERSION.`,
    );
  }
  // A target below the source's active version would skip source rows already on a version at or
  // above it, and the adapter cannot read such rows back after the move.
  if (to.activeVersion < from.activeVersion) {
    throw new Error(
      `Target KEK version ${to.activeVersion} is below the source active version ${from.activeVersion}; the target must be a newer generation.`,
    );
  }
  // The same KEK on both sides would re-wrap every key under the KEK it already has and still
  // bump the version, e.g. when the source env of an old deployment leaks into the target side.
  const sourceActive = decodeKekOnSide("source", from.activeKek);
  const targetActive = decodeKekOnSide("target", to.activeKek);
  if (sourceActive.equals(targetActive)) {
    throw new Error("Source and target resolve to the same KEK; check which environment is set.");
  }
  return {
    fromKeks: { ...from.previousKeks, [from.activeVersion]: from.activeKek },
    toKek: to.activeKek,
    toKekVersion: to.activeVersion,
    probeRowsOnTargetVersion: true,
  };
}

export const REWRAP_UNWRAP_FAILED = "unwrap failed";
export const REWRAP_TARGET_UNWRAP_FAILED = "unwrap failed under target kek";
export const REWRAP_DATABASE_ERROR = "database error";
const NO_FROM_KEK_REASON = /^no fromKek configured for kek_version \d+$/;
const DATABASE_ERROR_WITH_SQLSTATE = /^database error \([0-9A-Z]{5}\)$/;
const SQLSTATE = /^[0-9A-Z]{5}$/;

// Only the SQLSTATE of a failed statement is surfaced: it names the class of problem (missing
// privilege, lock timeout, read-only replica) while parameters and key material stay out.
function databaseErrorReason(error: unknown): string {
  const code = extractPgError(error)?.code;
  return code !== undefined && SQLSTATE.test(code)
    ? `${REWRAP_DATABASE_ERROR} (${code})`
    : REWRAP_DATABASE_ERROR;
}

/** Maps a failure reason to one that is safe to print: fixed texts only. */
export function printableRewrapReason(reason: string): string {
  const fixedTexts = [REWRAP_UNWRAP_FAILED, REWRAP_TARGET_UNWRAP_FAILED, REWRAP_DATABASE_ERROR];
  const isFixedText =
    fixedTexts.includes(reason) ||
    NO_FROM_KEK_REASON.test(reason) ||
    DATABASE_ERROR_WITH_SQLSTATE.test(reason);
  return isFixedText ? reason : REWRAP_DATABASE_ERROR;
}

export interface RewrapResult {
  readonly scanned: number;
  readonly rewrapped: number;
  readonly skippedErased: number;
  /** Rows whose UPDATE found them already moved, e.g. by a second rewrap run. */
  readonly skippedConcurrent: number;
  readonly failures: ReadonlyArray<{ readonly subjectId: string; readonly reason: string }>;
}

// Keyset pagination: the cursor moves past every visited row, including the ones left unchanged.
async function forEachRowBySubjectId<Row extends { readonly subject_id: string }>(
  fetchPageAfter: (cursor: string) => Promise<readonly Row[]>,
  visit: (row: Row) => void | Promise<void>,
): Promise<void> {
  let cursor = "";
  for (;;) {
    const rows = await fetchPageAfter(cursor);
    for (const row of rows) await visit(row);
    const last = rows[rows.length - 1];
    if (last === undefined) return;
    cursor = last.subject_id;
  }
}

// Rows already on the target version must unwrap under the target KEK, or the rotation
// would report success over keys nobody can read.
async function probeRowsOnTargetVersion({
  sql,
  toKek,
  toKekVersion,
  batchSize,
  failures,
}: {
  readonly sql: DbConnectionHandle["client"];
  readonly toKek: Buffer;
  readonly toKekVersion: number;
  readonly batchSize: number;
  readonly failures: Array<{ subjectId: string; reason: string }>;
}): Promise<void> {
  await forEachRowBySubjectId(
    (cursor) => sql<Array<{ subject_id: string; cipher_key: Uint8Array }>>`
      SELECT subject_id, cipher_key
      FROM kumiko_subject_keys
      WHERE kek_version = ${toKekVersion} AND cipher_key IS NOT NULL AND subject_id > ${cursor}
      ORDER BY subject_id ASC
      LIMIT ${batchSize}`,
    (row) => {
      try {
        unwrapDek(toKek, row.cipher_key);
      } catch {
        // Crypto errors are not forwarded: they must never carry key material to a log.
        failures.push({ subjectId: row.subject_id, reason: REWRAP_TARGET_UNWRAP_FAILED });
      }
    },
  );
}

type RewrapTally = {
  scanned: number;
  rewrapped: number;
  skippedErased: number;
  skippedConcurrent: number;
  readonly failures: Array<{ subjectId: string; reason: string }>;
};

async function storeRewrappedKey(
  sql: DbConnectionHandle["client"],
  row: { readonly subject_id: string; readonly kek_version: number },
  rewrap: { readonly cipherKey: Buffer; readonly kekVersion: number },
): Promise<"rewrapped" | "skippedConcurrent" | "skippedErased"> {
  const updated = await sql<Array<{ subject_id: string }>>`
    UPDATE kumiko_subject_keys
    SET cipher_key = ${rewrap.cipherKey}, kek_version = ${rewrap.kekVersion}
    WHERE subject_id = ${row.subject_id} AND kek_version = ${row.kek_version}
      AND erased_at IS NULL AND cipher_key IS NOT NULL
    RETURNING subject_id`;
  if (updated.length > 0) return "rewrapped";
  // The guard also misses a row a parallel run already moved; only a tombstone is "erased".
  const current = await sql<Array<{ cipher_key: Uint8Array | null }>>`
    SELECT cipher_key FROM kumiko_subject_keys
    WHERE subject_id = ${row.subject_id} AND erased_at IS NULL`;
  return current[0]?.cipher_key ? "skippedConcurrent" : "skippedErased";
}

async function rewrapSubjectRow({
  sql,
  row,
  fromKeks,
  toKek,
  toKekVersion,
  dryRun,
  result,
}: {
  readonly sql: DbConnectionHandle["client"];
  readonly row: { subject_id: string; cipher_key: Uint8Array | null; kek_version: number };
  readonly fromKeks: ReadonlyMap<number, Buffer>;
  readonly toKek: Buffer;
  readonly toKekVersion: number;
  readonly dryRun: boolean;
  readonly result: RewrapTally;
}): Promise<void> {
  result.scanned++;
  if (row.cipher_key === null) {
    result.skippedErased++;
    return;
  }
  const fromKek = fromKeks.get(row.kek_version);
  if (!fromKek) {
    result.failures.push({
      subjectId: row.subject_id,
      reason: `no fromKek configured for kek_version ${row.kek_version}`,
    });
    return;
  }
  let rewrapped: Buffer;
  try {
    rewrapped = wrapDek(toKek, unwrapDek(fromKek, row.cipher_key));
  } catch {
    // Crypto errors are not forwarded: they must never carry key material to a log.
    result.failures.push({ subjectId: row.subject_id, reason: REWRAP_UNWRAP_FAILED });
    return;
  }
  try {
    const outcome = dryRun
      ? "rewrapped"
      : await storeRewrappedKey(sql, row, { cipherKey: rewrapped, kekVersion: toKekVersion });
    result[outcome]++;
  } catch (error) {
    result.failures.push({ subjectId: row.subject_id, reason: databaseErrorReason(error) });
  }
}

// One-time KEK rotation (runbook: kek-rotation.md). Unwraps every live DEK
// wrapped with an older KEK generation and re-wraps it under the new KEK,
// bumping kek_version. Idempotent: rows already on toKekVersion are not
// selected; a second run reports 0. Erased tombstones (cipher_key NULL) are
// never touched. The UPDATE is guarded on the row's old kek_version, so a
// concurrent app writing fresh keys on the new version is never clobbered, and
// on a live cipher_key, so an erase landing after the SELECT cannot get the
// re-wrapped DEK written back into its tombstone.
export async function rewrapSubjectKeys(options: RewrapOptions): Promise<RewrapResult> {
  const keks = await resolveRewrapKeks(options);
  const toKekVersion = keks.toKekVersion;
  const toKek = decodePlatformKek(keks.toKek);
  const fromKeks = decodeKeksByVersion(keks.fromKeks);
  const batchSize = options.batchSize ?? 200;
  const connection = createDbConnection({
    url: options.databaseUrl,
    maxConnections: 2,
    rowLevelSecurity: "off", // key tables carry no tenant_id
  });
  const sql = connection.client;

  const failures: Array<{ subjectId: string; reason: string }> = [];
  const result = { scanned: 0, rewrapped: 0, skippedErased: 0, skippedConcurrent: 0, failures };
  try {
    if (keks.probeRowsOnTargetVersion) {
      await probeRowsOnTargetVersion({ sql, toKek, toKekVersion, batchSize, failures });
    }
    await forEachRowBySubjectId(
      (cursor) => sql<
        Array<{ subject_id: string; cipher_key: Uint8Array | null; kek_version: number }>
      >`
        SELECT subject_id, cipher_key, kek_version
        FROM kumiko_subject_keys
        WHERE kek_version <> ${toKekVersion} AND subject_id > ${cursor}
        ORDER BY subject_id ASC
        LIMIT ${batchSize}`,
      (row) =>
        rewrapSubjectRow({
          sql,
          row,
          fromKeks,
          toKek,
          toKekVersion,
          dryRun: options.dryRun === true,
          result,
        }),
    );
  } finally {
    await connection.close();
  }
  return result;
}
