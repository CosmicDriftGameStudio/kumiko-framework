// Rewrap across two KEK sources: each side is a plaintext KEK or KMS wiring
// (key id + token + KEK ciphertext). The Key Manager is a fake fetch, so no
// real provider is involved.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { rewrapBlindIndexKey } from "../kek-rewrap.ts";
import type { KmsContext, SubjectId } from "../kms-adapter.ts";
import { createPgKmsAdapter, printableRewrapReason, rewrapSubjectKeys } from "../pg-kms-adapter.ts";

const baseUrl = process.env["TEST_DATABASE_URL"];
if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");

const testDb = await createTestDb();
const DB_URL = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);

const KEK_V1 = Buffer.alloc(32, 1).toString("base64");
const KEK_V2 = Buffer.alloc(32, 2).toString("base64");
const KEK_OTHER = Buffer.alloc(32, 5).toString("base64");
const BLIND_INDEX_KEY = Buffer.alloc(32, 7).toString("base64");
const ctx: KmsContext = { requestId: "kek-rewrap-test" };
const freshUser = (): SubjectId => ({ kind: "user", userId: randomUUID() });

// Reversible fake: "sealed:" + plaintext, so decrypt and encrypt round-trip.
const fakeKeyManager = (async (url: string | URL, init?: RequestInit) => {
  const body: unknown = JSON.parse(String(init?.body));
  const ciphertext = propertyOf(body, "ciphertext");
  const plaintext = propertyOf(body, "plaintext");
  if (String(url).endsWith("/decrypt") && typeof ciphertext === "string") {
    return Response.json({ plaintext: ciphertext.replace(/^sealed:/, "") });
  }
  if (String(url).endsWith("/encrypt") && typeof plaintext === "string") {
    return Response.json({ ciphertext: `sealed:${plaintext}` });
  }
  return new Response("unexpected", { status: 400 });
}) as typeof globalThis.fetch;

const kmsEnv = (plaintextKek: string, version: number) => ({
  PLATFORM_KEK_CIPHERTEXT: `sealed:${plaintextKek}`,
  PLATFORM_KEK_KMS_KEY_ID: "key-id",
  PLATFORM_KEK_KMS_TOKEN: "token",
  PLATFORM_KEK_VERSION: String(version),
});
const plainEnv = (kek: string, version: number) => ({
  PLATFORM_KEK: kek,
  PLATFORM_KEK_VERSION: String(version),
});

const raw = new Bun.SQL(DB_URL, { max: 1 });

afterAll(async () => {
  await raw.close();
  await testDb.cleanup();
});

beforeEach(async () => {
  const boot = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: KEK_V1 });
  await boot.health();
  await boot.close();
  await raw`TRUNCATE kumiko_subject_keys`;
});

async function seed(kek: string, count: number): Promise<SubjectId[]> {
  const adapter = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: kek });
  const subjects: SubjectId[] = [];
  for (let i = 0; i < count; i++) {
    const subject = freshUser();
    await adapter.createKey(subject, ctx);
    subjects.push(subject);
  }
  await adapter.close();
  return subjects;
}

async function readableUnderV2(kek: string, subjects: SubjectId[]): Promise<boolean> {
  const adapter = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: kek, kekVersion: 2 });
  try {
    await Promise.all(subjects.map((s) => adapter.getKey(s, ctx)));
    return true;
  } catch {
    return false;
  } finally {
    await adapter.close();
  }
}

describe("rewrapSubjectKeys across KEK sources", () => {
  test("KMS-form source to plaintext target; dry run changes nothing", async () => {
    const subjects = await seed(KEK_V1, 3);
    const sources = {
      fromSource: { env: kmsEnv(KEK_V1, 1), fetch: fakeKeyManager },
      toSource: { env: plainEnv(KEK_V2, 2), fetch: fakeKeyManager },
    };

    const dry = await rewrapSubjectKeys({ databaseUrl: DB_URL, ...sources, dryRun: true });
    expect(dry.rewrapped).toBe(3);
    const stillV1 = await raw<Array<{ kek_version: number }>>`
      SELECT DISTINCT kek_version FROM kumiko_subject_keys`;
    expect(stillV1.map((r) => r.kek_version)).toEqual([1]);
    expect(await readableUnderV2(KEK_V2, subjects)).toBe(false);

    const applied = await rewrapSubjectKeys({ databaseUrl: DB_URL, ...sources });
    expect(applied.failures).toEqual([]);
    expect(applied.rewrapped).toBe(3);
    expect(await readableUnderV2(KEK_V2, subjects)).toBe(true);
  });

  test("plaintext source to KMS-form target", async () => {
    const subjects = await seed(KEK_V1, 2);

    const result = await rewrapSubjectKeys({
      databaseUrl: DB_URL,
      fromSource: { env: plainEnv(KEK_V1, 1), fetch: fakeKeyManager },
      toSource: { env: kmsEnv(KEK_V2, 2), fetch: fakeKeyManager },
    });
    expect(result.rewrapped).toBe(2);
    expect(await readableUnderV2(KEK_V2, subjects)).toBe(true);
  });

  test("equal source and target versions are refused, not a silent no-op", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: plainEnv(KEK_V2, 1) },
      }),
    ).rejects.toThrow(/distinct PLATFORM_KEK_VERSION/);
  });

  test("a target version equal to a previous source version is refused", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: {
          env: {
            ...plainEnv(KEK_V2, 3),
            PLATFORM_KEK_PREVIOUS: KEK_V1,
            PLATFORM_KEK_PREVIOUS_VERSION: "2",
          },
        },
        toSource: { env: plainEnv(KEK_V1, 2) },
      }),
    ).rejects.toThrow(/previous source version/);
  });

  test("a previous source version not older than the active one is refused", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: {
          env: {
            ...plainEnv(KEK_V2, 1),
            PLATFORM_KEK_PREVIOUS: KEK_V1,
            PLATFORM_KEK_PREVIOUS_VERSION: "1",
          },
        },
        toSource: { env: plainEnv(KEK_V1, 2) },
      }),
    ).rejects.toThrow(/must be older than the active kekVersion 1/);
  });

  test.each([
    ["PREVIOUS_VERSION without PREVIOUS", { PLATFORM_KEK_PREVIOUS_VERSION: "1" }],
    ["PREVIOUS without PREVIOUS_VERSION", { PLATFORM_KEK_PREVIOUS: KEK_V1 }],
  ])("%s is refused", async (_label, previous) => {
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: { ...plainEnv(KEK_V1, 2), ...previous } },
        toSource: { env: plainEnv(KEK_V2, 3) },
      }),
    ).rejects.toThrow(
      /PLATFORM_KEK_PREVIOUS(_VERSION)? (and PLATFORM_KEK_PREVIOUS_VERSION )?must be set/,
    );
  });

  test("an erased tombstone stays erased and keeps its version", async () => {
    const [live, erased] = await seed(KEK_V1, 2);
    if (!live || !erased) throw new Error("seed failed");
    const adapter = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: KEK_V1 });
    await adapter.eraseKey(erased, ctx);
    await adapter.close();

    const result = await rewrapSubjectKeys({
      databaseUrl: DB_URL,
      fromSource: { env: plainEnv(KEK_V1, 1) },
      toSource: { env: plainEnv(KEK_V2, 2) },
    });
    expect(result.rewrapped).toBe(1);
    expect(result.skippedErased).toBe(1);
    const rows = await raw<Array<{ cipher_key: Uint8Array | null; kek_version: number }>>`
      SELECT cipher_key, kek_version FROM kumiko_subject_keys WHERE erased_at IS NOT NULL`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.cipher_key).toBeNull();
    expect(rows[0]?.kek_version).toBe(1);
  });

  test("a key erased after the scan is not written back into its tombstone", async () => {
    await seed(KEK_V1, 2);
    const ids = await raw<Array<{ subject_id: string }>>`
      SELECT subject_id FROM kumiko_subject_keys ORDER BY subject_id ASC`;
    const later = ids[1]?.subject_id;
    if (!later) throw new Error("seed failed");
    // Both rows are read in one batch; re-wrapping the first erases the second
    // before its UPDATE runs, like an erase request landing mid-run.
    await raw`
      CREATE FUNCTION erase_later_subject() RETURNS trigger AS $$
      BEGIN
        UPDATE kumiko_subject_keys SET cipher_key = NULL, erased_at = now()
        WHERE kek_version = 1 AND erased_at IS NULL;
        RETURN NULL;
      END $$ LANGUAGE plpgsql`;
    await raw`
      CREATE TRIGGER erase_later_subject AFTER UPDATE ON kumiko_subject_keys
      FOR EACH ROW WHEN (OLD.kek_version = 1 AND NEW.kek_version = 2)
      EXECUTE FUNCTION erase_later_subject()`;
    try {
      const result = await rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: plainEnv(KEK_V2, 2) },
      });
      expect(result.rewrapped).toBe(1);
      expect(result.skippedErased).toBe(1);
      const rows = await raw<Array<{ cipher_key: Uint8Array | null; kek_version: number }>>`
        SELECT cipher_key, kek_version FROM kumiko_subject_keys WHERE subject_id = ${later}`;
      expect(rows[0]?.cipher_key).toBeNull();
      expect(rows[0]?.kek_version).toBe(1);
    } finally {
      await raw`DROP TRIGGER erase_later_subject ON kumiko_subject_keys`;
      await raw`DROP FUNCTION erase_later_subject()`;
    }
  });

  test("a target version below the source active version is refused", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V2, 2) },
        toSource: { env: plainEnv(KEK_V1, 1) },
      }),
    ).rejects.toThrow(/below the source active version 2/);
  });

  test("a row on the target version that the target KEK cannot unwrap is a failure, also in a dry run", async () => {
    await seed(KEK_V1, 1);
    const foreign = createPgKmsAdapter({
      databaseUrl: DB_URL,
      platformKek: KEK_OTHER,
      kekVersion: 2,
    });
    await foreign.createKey(freshUser(), ctx);
    await foreign.close();

    const result = await rewrapSubjectKeys({
      databaseUrl: DB_URL,
      fromSource: { env: plainEnv(KEK_V1, 1) },
      toSource: { env: plainEnv(KEK_V2, 2) },
      dryRun: true,
    });
    expect(result.failures.map((f) => f.reason)).toEqual(["unwrap failed under target kek"]);
    expect(printableRewrapReason("unwrap failed under target kek")).toBe(
      "unwrap failed under target kek",
    );
  });

  test("the same KEK on both sides is refused even with distinct versions", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: plainEnv(KEK_V1, 2) },
      }),
    ).rejects.toThrow(/same KEK/);
  });

  test("plaintext and ciphertext in one slot are refused and name the side", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: { ...plainEnv(KEK_V2, 2), PLATFORM_KEK_CIPHERTEXT: "sealed:stale" } },
      }),
    ).rejects.toThrow(/^target side: PLATFORM_KEK and PLATFORM_KEK_CIPHERTEXT are both set/);
  });

  test("a missing source KEK names the source side", async () => {
    await seed(KEK_V1, 1);
    await expect(
      rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: {} },
        toSource: { env: plainEnv(KEK_V2, 2) },
      }),
    ).rejects.toThrow(/^source side: No KEK configured/);
  });

  test("a failed UPDATE reports its SQLSTATE and nothing else", async () => {
    await seed(KEK_V1, 1);
    await raw`
      CREATE FUNCTION deny_rewrap_update() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'secret-detail-must-not-leak' USING ERRCODE = '42501';
      END $$ LANGUAGE plpgsql`;
    await raw`
      CREATE TRIGGER deny_rewrap_update BEFORE UPDATE ON kumiko_subject_keys
      FOR EACH ROW EXECUTE FUNCTION deny_rewrap_update()`;
    try {
      const result = await rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: plainEnv(KEK_V2, 2) },
      });
      expect(result.rewrapped).toBe(0);
      expect(result.failures.map((f) => f.reason)).toEqual(["database error (42501)"]);
      expect(printableRewrapReason("database error (42501)")).toBe("database error (42501)");
      expect(printableRewrapReason("database error (not a code)")).toBe("database error");
    } finally {
      await raw`DROP TRIGGER deny_rewrap_update ON kumiko_subject_keys`;
      await raw`DROP FUNCTION deny_rewrap_update()`;
    }
  });

  test("a row moved by a parallel run is counted as concurrent, not as erased", async () => {
    await seed(KEK_V1, 2);
    // Re-wrapping the first row moves the second one to version 2 before its UPDATE runs,
    // like a parallel rewrap run; its cipher_key stays live.
    await raw`
      CREATE FUNCTION move_later_subject() RETURNS trigger AS $$
      BEGIN
        UPDATE kumiko_subject_keys SET kek_version = 2
        WHERE kek_version = 1 AND erased_at IS NULL;
        RETURN NULL;
      END $$ LANGUAGE plpgsql`;
    await raw`
      CREATE TRIGGER move_later_subject AFTER UPDATE ON kumiko_subject_keys
      FOR EACH ROW WHEN (OLD.kek_version = 1 AND NEW.kek_version = 2)
      EXECUTE FUNCTION move_later_subject()`;
    try {
      const result = await rewrapSubjectKeys({
        databaseUrl: DB_URL,
        fromSource: { env: plainEnv(KEK_V1, 1) },
        toSource: { env: plainEnv(KEK_V2, 2) },
      });
      expect(result.rewrapped).toBe(1);
      expect(result.skippedConcurrent).toBe(1);
      expect(result.skippedErased).toBe(0);
    } finally {
      await raw`DROP TRIGGER move_later_subject ON kumiko_subject_keys`;
      await raw`DROP FUNCTION move_later_subject()`;
    }
  });

  test("a wrong source KEK reports failures without leaking any KEK", async () => {
    await seed(KEK_V1, 1);
    const wrong = Buffer.alloc(32, 9).toString("base64");
    const result = await rewrapSubjectKeys({
      databaseUrl: DB_URL,
      fromSource: { env: plainEnv(wrong, 1) },
      toSource: { env: plainEnv(KEK_V2, 2) },
    });
    expect(result.rewrapped).toBe(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.reason).toBe("unwrap failed");
    const reasons = JSON.stringify(result.failures);
    for (const secret of [KEK_V1, KEK_V2, wrong]) expect(reasons).not.toContain(secret);
  });
});

describe("rewrapBlindIndexKey", () => {
  test("decrypts the source ciphertext and re-encrypts it under the target key", async () => {
    const sealed = await rewrapBlindIndexKey({
      source: {
        env: {
          KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: `sealed:${BLIND_INDEX_KEY}`,
          PLATFORM_KEK_KMS_KEY_ID: "source-key",
          PLATFORM_KEK_KMS_TOKEN: "source-token",
        },
        fetch: fakeKeyManager,
      },
      target: {
        env: { PLATFORM_KEK_KMS_KEY_ID: "target-key", PLATFORM_KEK_KMS_TOKEN: "target-token" },
        fetch: fakeKeyManager,
      },
    });
    expect(sealed).toBe(`sealed:${BLIND_INDEX_KEY}`);
  });

  test("a blind-index key that is not 32 bytes is refused before re-encryption", async () => {
    await expect(
      rewrapBlindIndexKey({
        source: {
          env: { KUMIKO_BLIND_INDEX_KEY: Buffer.alloc(16, 7).toString("base64") },
        },
        target: { env: { PLATFORM_KEK_KMS_KEY_ID: "k", PLATFORM_KEK_KMS_TOKEN: "t" } },
      }),
    ).rejects.toThrow(/Blind-index key must be 32 bytes/);
  });

  test("missing source key fails with a message that names env vars only", async () => {
    await expect(
      rewrapBlindIndexKey({
        source: { env: {} },
        target: { env: { PLATFORM_KEK_KMS_KEY_ID: "k", PLATFORM_KEK_KMS_TOKEN: "t" } },
      }),
    ).rejects.toThrow(/SOURCE_KUMIKO_BLIND_INDEX_KEY/);
  });
});
