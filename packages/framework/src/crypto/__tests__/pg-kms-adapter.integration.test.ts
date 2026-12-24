import { describe, expect, test } from "bun:test";
import { resolveKmsWiring } from "../kms-wiring.ts";
import { describeKmsAdapterContract } from "./kms-adapter-contract.ts";
import {
  ctx,
  freshUser,
  KEK_V1,
  KEK_V2,
  kekOf,
  subjectKeysDatabase,
} from "./subject-keys-stage.ts";

const keys = subjectKeysDatabase();

describeKmsAdapterContract("PgKmsAdapter", () => keys.adapter());

describe("PgKmsAdapter — pg specifics", () => {
  test("rejects a platformKek that does not decode to 32 bytes", () => {
    expect(() => keys.adapter(Buffer.from("too-short").toString("base64"))).toThrow("32 bytes");
  });

  test("DEKs survive across adapter instances", async () => {
    const { subjects, deks } = await keys.seed(1);
    const second = keys.adapter();
    expect(await Promise.all(subjects.map((s) => second.getKey(s, ctx)))).toEqual(deks);
  });

  test("a different platform KEK cannot unwrap stored DEKs", async () => {
    const user = freshUser();
    await keys.adapter().createKey(user, ctx);
    await expect(keys.adapter(kekOf(9)).getKey(user, ctx)).rejects.toThrow();
  });

  test("erase leaves an audit tombstone without key material; a repeat erase keeps it", async () => {
    const user = freshUser();
    const kms = keys.adapter();
    await kms.createKey(user, ctx);
    await kms.eraseKey(user, { ...ctx, userId: "operator-1", eraseReason: "user-forget" });
    const tombstone = await keys.storedKeys();
    expect(tombstone).toMatchObject([
      { cipher_key: null, erased_by: "operator-1", erase_reason: "user-forget" },
    ]);
    expect(await keys.keyStates()).toEqual(["v1 erased"]);

    await kms.eraseKey(user, { ...ctx, userId: "operator-2", eraseReason: "tenant-destroy" });
    expect(await keys.storedKeys()).toEqual(tombstone);
  });

  // API and worker processes boot at the same time against a database without the table.
  test("concurrent cold-start createSchema across processes does not crash", async () => {
    await keys.sql()`DROP TABLE kumiko_subject_keys`;
    const processes = Array.from({ length: 4 }, () => keys.adapter(KEK_V1, { maxConnections: 1 }));
    const healths = await Promise.all(processes.map((kms) => kms.health()));
    expect(healths.map(({ ok }) => ok)).toEqual([true, true, true, true]);
  });

  // The pool resolveKmsWiring opens is what kept ops scripts from exiting. Proving release needs a
  // pool that was genuinely open, so the health() before close is half the assertion.
  test("resolveKmsWiring's close releases the pool it opened", async () => {
    const wiring = resolveKmsWiring({
      PLATFORM_KEK: KEK_V1,
      SUBJECT_KEYS_DATABASE_URL: keys.url(),
      KUMIKO_BLIND_INDEX_KEY: "blind-index-key",
    });
    if (!("kms" in wiring)) throw new Error("unreachable");

    expect((await wiring.kms.health()).ok).toBe(true);
    await wiring.close();
    await expect(wiring.kms.health()).rejects.toThrow();
  });
});

describe("PgKmsAdapter during a KEK rotation", () => {
  test("the new active KEK plus previousKeks reads v1 rows; new writes carry v2", async () => {
    const { subjects, deks } = await keys.seed(1);
    const rotating = keys.adapter(KEK_V2, { kekVersion: 2, previousKeks: { 1: KEK_V1 } });
    expect(await Promise.all(subjects.map((s) => rotating.getKey(s, ctx)))).toEqual(deks);

    await rotating.createKey(freshUser(), ctx);
    expect(await keys.keyStates()).toEqual(["v1 live", "v2 live"]);
  });

  // Must not look like an erased subject.
  test("unknown generation without previousKeks is a loud config error", async () => {
    const user = freshUser();
    await keys.adapter().createKey(user, ctx);
    const misconfigured = keys.adapter(KEK_V2, { kekVersion: 2 });
    await expect(misconfigured.getKey(user, ctx)).rejects.toThrow(/pass previousKeks/);
  });

  test("previousKeks newer than the active version is rejected at construction", () => {
    expect(() => keys.adapter(KEK_V1, { previousKeks: { 2: KEK_V2 } })).toThrow(/must be older/);
  });
});
