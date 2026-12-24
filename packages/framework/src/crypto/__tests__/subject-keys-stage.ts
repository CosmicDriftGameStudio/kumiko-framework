import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { randomUUID } from "node:crypto";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";
import type { SubjectId } from "../kms-adapter.ts";
import { PgKmsAdapter, type PgKmsAdapterOptions } from "../pg-kms-adapter.ts";

export const kekOf = (byte: number) => Buffer.alloc(32, byte).toString("base64");
export const KEK_V1 = kekOf(1);
export const KEK_V2 = kekOf(2);

export const ctx = { requestId: "subject-keys-test" };
export const freshUser = (): SubjectId => ({ kind: "user", userId: randomUUID() });

type StoredKey = {
  readonly subject_id: string;
  readonly cipher_key: Uint8Array | null;
  readonly kek_version: number;
  readonly erased_at: Date | null;
  readonly erased_by: string | null;
  readonly erase_reason: string | null;
};

/** A subject-keys database of its own whose key table is empty at the start of each test. */
export function subjectKeysDatabase() {
  let testDb: TestDb;
  let sql: Bun.SQL;
  const opened: PgKmsAdapter[] = [];
  const url = () => testDatabaseUrl().replace(/\/[^/]+$/, `/${testDb.dbName}`);

  /** An adapter on this database, closed after the test. */
  function adapter(
    platformKek = KEK_V1,
    options: Omit<PgKmsAdapterOptions, "databaseUrl" | "platformKek"> = {},
  ): PgKmsAdapter {
    const kms = new PgKmsAdapter({ databaseUrl: url(), platformKek, ...options });
    opened.push(kms);
    return kms;
  }

  beforeAll(async () => {
    testDb = await createTestDb();
    sql = new Bun.SQL(url(), { max: 1 });
  });
  beforeEach(async () => {
    await adapter().health();
    await sql`TRUNCATE kumiko_subject_keys`;
  });
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((kms) => kms.close()));
  });
  afterAll(async () => {
    await sql.close();
    await testDb.cleanup();
  });

  const storedKeys = async (): Promise<StoredKey[]> =>
    Array.from(
      await sql<StoredKey[]>`SELECT * FROM kumiko_subject_keys ORDER BY kek_version, subject_id`,
    );

  return {
    url,
    adapter,
    storedKeys,
    sql: () => sql,

    /** Keys of `count` new users, wrapped with version 1. */
    async seed(count: number): Promise<{ subjects: SubjectId[]; deks: Buffer[] }> {
      const kms = adapter();
      const subjects = Array.from({ length: count }, freshUser);
      for (const subject of subjects) await kms.createKey(subject, ctx);
      return { subjects, deks: await Promise.all(subjects.map((s) => kms.getKey(s, ctx))) };
    },

    /** Every stored key as "v1 live" or "v1 erased". */
    async keyStates(): Promise<string[]> {
      return (await storedKeys()).map(({ cipher_key, erased_at, kek_version }) => {
        if ((cipher_key === null) !== (erased_at !== null)) return `v${kek_version} inconsistent`;
        return `v${kek_version} ${cipher_key ? "live" : "erased"}`;
      });
    },
  };
}
