// Rewrap from one KEK version to the next. Each side is a plaintext KEK or KMS wiring (key id +
// token + KEK ciphertext); the Key Manager is a fake fetch, so no real provider is involved.

import { afterEach, describe, expect, test } from "bun:test";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { rewrapBlindIndexKey } from "../kek-rewrap.ts";
import type { KekSourceEnv } from "../kek-source.ts";
import type { SubjectId } from "../kms-adapter.ts";
import { printableRewrapReason, rewrapSubjectKeys } from "../pg-kms-adapter.ts";
import {
  ctx,
  freshUser,
  KEK_V1,
  KEK_V2,
  kekOf,
  subjectKeysDatabase,
} from "./subject-keys-stage.ts";

const BLIND_INDEX_KEY = kekOf(7);
const keys = subjectKeysDatabase();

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

const rewrap = (
  from: KekSourceEnv,
  to: KekSourceEnv,
  options: { dryRun?: boolean; fetch?: typeof globalThis.fetch } = {},
) =>
  rewrapSubjectKeys({
    databaseUrl: keys.url(),
    fromSource: { env: from, fetch: options.fetch },
    toSource: { env: to, fetch: options.fetch },
    dryRun: options.dryRun,
  });

const rewrapV1ToV2 = () => rewrap(plainEnv(KEK_V1, 1), plainEnv(KEK_V2, 2));

const rewrapWithKeks = (
  fromKeks: Record<number, string>,
  options: { batchSize?: number; dryRun?: boolean } = {},
) =>
  rewrapSubjectKeys({
    databaseUrl: keys.url(),
    fromKeks,
    toKek: KEK_V2,
    toKekVersion: 2,
    ...options,
  });

async function deksUnderV2(subjects: readonly SubjectId[]): Promise<Buffer[]> {
  const v2 = keys.adapter(KEK_V2, { kekVersion: 2 });
  return Promise.all(subjects.map((subject) => v2.getKey(subject, ctx)));
}

const unchanged = { scanned: 0, rewrapped: 0, skippedErased: 0, skippedConcurrent: 0 };

describe("rewrapSubjectKeys", () => {
  test("migrates the estate; DEKs stay identical; idempotent", async () => {
    const { subjects, deks } = await keys.seed(3);

    const first = await rewrapWithKeks({ 1: KEK_V1 }, { batchSize: 2 });
    expect(first).toMatchObject({ rewrapped: 3, failures: [] });
    expect(await deksUnderV2(subjects)).toEqual(deks);

    expect(await rewrapWithKeks({ 1: KEK_V1 })).toEqual({ ...unchanged, failures: [] });
  });

  test("dryRun counts but writes nothing", async () => {
    await keys.seed(2);
    const dry = await rewrapWithKeks({ 1: KEK_V1 }, { dryRun: true });
    expect(dry.rewrapped).toBe(2);
    expect(await keys.keyStates()).toEqual(["v1 live", "v1 live"]);
  });

  test("missing fromKek for a generation lands in failures, not a crash", async () => {
    await keys.seed(1);
    expect(await rewrapWithKeks({})).toMatchObject({
      rewrapped: 0,
      failures: [{ reason: expect.stringContaining("no fromKek configured") }],
    });
  });
});

describe("rewrapSubjectKeys across KEK sources", () => {
  test("KMS-form source to plaintext target; dry run changes nothing", async () => {
    const { subjects, deks } = await keys.seed(3);
    const run = (dryRun?: boolean) =>
      rewrap(kmsEnv(KEK_V1, 1), plainEnv(KEK_V2, 2), { fetch: fakeKeyManager, dryRun });

    expect((await run(true)).rewrapped).toBe(3);
    expect(await keys.keyStates()).toEqual(["v1 live", "v1 live", "v1 live"]);
    await expect(deksUnderV2(subjects)).rejects.toThrow();

    expect(await run()).toMatchObject({ rewrapped: 3, failures: [] });
    expect(await deksUnderV2(subjects)).toEqual(deks);
  });

  test("plaintext source to KMS-form target", async () => {
    const { subjects, deks } = await keys.seed(2);
    const result = await rewrap(plainEnv(KEK_V1, 1), kmsEnv(KEK_V2, 2), { fetch: fakeKeyManager });
    expect(result.rewrapped).toBe(2);
    expect(await deksUnderV2(subjects)).toEqual(deks);
  });

  const previousPair =
    /PLATFORM_KEK_PREVIOUS(_VERSION)? (and PLATFORM_KEK_PREVIOUS_VERSION )?must be set/;

  test.each<[string, KekSourceEnv, KekSourceEnv, RegExp]>([
    [
      "equal source and target versions (not a silent no-op)",
      plainEnv(KEK_V1, 1),
      plainEnv(KEK_V2, 1),
      /distinct PLATFORM_KEK_VERSION/,
    ],
    [
      "a target version equal to a previous source version",
      { ...plainEnv(KEK_V2, 3), PLATFORM_KEK_PREVIOUS: KEK_V1, PLATFORM_KEK_PREVIOUS_VERSION: "2" },
      plainEnv(KEK_V1, 2),
      /previous source version/,
    ],
    [
      "a previous source version not older than the active one",
      { ...plainEnv(KEK_V2, 1), PLATFORM_KEK_PREVIOUS: KEK_V1, PLATFORM_KEK_PREVIOUS_VERSION: "1" },
      plainEnv(KEK_V1, 2),
      /must be older than the active kekVersion 1/,
    ],
    [
      "PREVIOUS_VERSION without PREVIOUS",
      { ...plainEnv(KEK_V1, 2), PLATFORM_KEK_PREVIOUS_VERSION: "1" },
      plainEnv(KEK_V2, 3),
      previousPair,
    ],
    [
      "PREVIOUS without PREVIOUS_VERSION",
      { ...plainEnv(KEK_V1, 2), PLATFORM_KEK_PREVIOUS: KEK_V1 },
      plainEnv(KEK_V2, 3),
      previousPair,
    ],
    [
      "a target version below the source active version",
      plainEnv(KEK_V2, 2),
      plainEnv(KEK_V1, 1),
      /below the source active version 2/,
    ],
    [
      "the same KEK on both sides, even with distinct versions,",
      plainEnv(KEK_V1, 1),
      plainEnv(KEK_V1, 2),
      /same KEK/,
    ],
    [
      "plaintext and ciphertext in one slot (naming the side)",
      plainEnv(KEK_V1, 1),
      { ...plainEnv(KEK_V2, 2), PLATFORM_KEK_CIPHERTEXT: "sealed:stale" },
      /^target side: PLATFORM_KEK and PLATFORM_KEK_CIPHERTEXT are both set/,
    ],
    [
      "a missing source KEK (naming the source side)",
      {},
      plainEnv(KEK_V2, 2),
      /^source side: No KEK configured/,
    ],
  ])("%s is refused", async (_name, from, to, error) => {
    await keys.seed(1);
    await expect(rewrap(from, to)).rejects.toThrow(error);
    expect(await keys.keyStates()).toEqual(["v1 live"]);
  });

  test("an erased tombstone stays erased and keeps its version", async () => {
    const [erased = freshUser()] = (await keys.seed(2)).subjects;
    await keys.adapter().eraseKey(erased, ctx);

    expect(await rewrapV1ToV2()).toMatchObject({ rewrapped: 1, skippedErased: 1 });
    expect(await keys.keyStates()).toEqual(["v1 erased", "v2 live"]);
  });

  test("a row on the target version that the target KEK cannot unwrap is a failure, also in a dry run", async () => {
    await keys.seed(1);
    await keys.adapter(kekOf(5), { kekVersion: 2 }).createKey(freshUser(), ctx);

    const result = await rewrap(plainEnv(KEK_V1, 1), plainEnv(KEK_V2, 2), { dryRun: true });
    const reason = "unwrap failed under target kek";
    expect(result.failures.map((failure) => failure.reason)).toEqual([reason]);
    expect(printableRewrapReason(reason)).toBe(reason);
  });

  test("a wrong source KEK reports failures without leaking any KEK", async () => {
    await keys.seed(1);
    const wrong = kekOf(9);
    const result = await rewrap(plainEnv(wrong, 1), plainEnv(KEK_V2, 2));
    expect(result).toMatchObject({ rewrapped: 0, failures: [{ reason: "unwrap failed" }] });
    const reasons = JSON.stringify(result.failures);
    for (const secret of [KEK_V1, KEK_V2, wrong]) expect(reasons).not.toContain(secret);
  });

  describe("while something else changes the rows", () => {
    // Both rows are read in one batch; `interfere` changes the second one after the first is
    // re-wrapped and before its own UPDATE runs.
    const interfereAfterFirstRewrap = () => keys.sql()`
      CREATE TRIGGER interfere AFTER UPDATE ON kumiko_subject_keys
      FOR EACH ROW WHEN (OLD.kek_version = 1 AND NEW.kek_version = 2)
      EXECUTE FUNCTION interfere()`;

    afterEach(async () => {
      await keys.sql()`DROP FUNCTION interfere() CASCADE`;
    });

    test("a key erased after the scan is not written back into its tombstone", async () => {
      await keys.seed(2);
      await keys.sql()`
        CREATE FUNCTION interfere() RETURNS trigger AS $$
        BEGIN
          UPDATE kumiko_subject_keys SET cipher_key = NULL, erased_at = now()
          WHERE kek_version = 1 AND erased_at IS NULL;
          RETURN NULL;
        END $$ LANGUAGE plpgsql`;
      await interfereAfterFirstRewrap();

      expect(await rewrapV1ToV2()).toMatchObject({ rewrapped: 1, skippedErased: 1 });
      expect(await keys.keyStates()).toEqual(["v1 erased", "v2 live"]);
    });

    test("a row moved by a parallel run is counted as concurrent, not as erased", async () => {
      await keys.seed(2);
      await keys.sql()`
        CREATE FUNCTION interfere() RETURNS trigger AS $$
        BEGIN
          UPDATE kumiko_subject_keys SET kek_version = 2
          WHERE kek_version = 1 AND erased_at IS NULL;
          RETURN NULL;
        END $$ LANGUAGE plpgsql`;
      await interfereAfterFirstRewrap();

      expect(await rewrapV1ToV2()).toMatchObject({
        rewrapped: 1,
        skippedConcurrent: 1,
        skippedErased: 0,
      });
    });

    test("a failed UPDATE reports its SQLSTATE and nothing else", async () => {
      await keys.seed(1);
      await keys.sql()`
        CREATE FUNCTION interfere() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'secret-detail-must-not-leak' USING ERRCODE = '42501';
        END $$ LANGUAGE plpgsql`;
      await keys.sql()`
        CREATE TRIGGER interfere BEFORE UPDATE ON kumiko_subject_keys
        FOR EACH ROW EXECUTE FUNCTION interfere()`;

      const result = await rewrapV1ToV2();
      const reason = "database error (42501)";
      expect(result.rewrapped).toBe(0);
      expect(result.failures.map((failure) => failure.reason)).toEqual([reason]);
      expect(printableRewrapReason(reason)).toBe(reason);
      expect(printableRewrapReason("database error (not a code)")).toBe("database error");
    });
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

  const kmsTarget = { env: { PLATFORM_KEK_KMS_KEY_ID: "k", PLATFORM_KEK_KMS_TOKEN: "t" } };

  test.each<[string, KekSourceEnv, RegExp]>([
    [
      "a blind-index key that is not 32 bytes is refused before re-encryption",
      { KUMIKO_BLIND_INDEX_KEY: Buffer.alloc(16, 7).toString("base64") },
      /Blind-index key must be 32 bytes/,
    ],
    [
      "missing source key fails with a message that names env vars only",
      {},
      /SOURCE_KUMIKO_BLIND_INDEX_KEY/,
    ],
  ])("%s", async (_name, env, error) => {
    await expect(rewrapBlindIndexKey({ source: { env }, target: kmsTarget })).rejects.toThrow(
      error,
    );
  });
});
