// `kumiko kek rewrap` and `rewrap-blind-index-key` against a real subject-keys
// database. The Key Manager is a fake fetch; assertions cover the captured
// output so a key leaking to stdout or stderr fails the test.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createPgKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { runKekRewrap, runKekRewrapBlindIndexKey } from "../kek";

const baseUrl = process.env["TEST_DATABASE_URL"];
if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");

const testDb = await createTestDb();
const DB_URL = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);

const KEK_V1 = Buffer.alloc(32, 1).toString("base64");
const KEK_V2 = Buffer.alloc(32, 2).toString("base64");
const BLIND_INDEX_KEY = Buffer.alloc(32, 7).toString("base64");
const KMS_TOKEN = "kms-token-secret";
const SECRETS = [KEK_V1, KEK_V2, BLIND_INDEX_KEY, KMS_TOKEN];
const kmsContext = { requestId: "kek-cli-test" };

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

function capture() {
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), err: (s: string) => lines.push(s) };
  return { lines, out, text: () => lines.join("\n") };
}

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

async function seedV1(count: number) {
  const adapter = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: KEK_V1 });
  const subjects = [];
  for (let i = 0; i < count; i++) {
    const subject = { kind: "user" as const, userId: randomUUID() };
    await adapter.createKey(subject, kmsContext);
    subjects.push(subject);
  }
  await adapter.close();
  return subjects;
}

async function expectReadableUnderV2(subjects: Awaited<ReturnType<typeof seedV1>>) {
  const target = createPgKmsAdapter({ databaseUrl: DB_URL, platformKek: KEK_V2, kekVersion: 2 });
  try {
    for (const subject of subjects) {
      expect((await target.getKey(subject, kmsContext)).length).toBe(32);
    }
  } finally {
    await target.close();
  }
}

const kmsSourceEnv = {
  SUBJECT_KEYS_DATABASE_URL: DB_URL,
  SOURCE_PLATFORM_KEK_CIPHERTEXT: `sealed:${KEK_V1}`,
  SOURCE_PLATFORM_KEK_KMS_KEY_ID: "source-key",
  SOURCE_PLATFORM_KEK_KMS_TOKEN: KMS_TOKEN,
  SOURCE_PLATFORM_KEK_VERSION: "1",
  PLATFORM_KEK: KEK_V2,
  PLATFORM_KEK_VERSION: "2",
};

describe("kumiko kek rewrap", () => {
  test("dry run writes nothing; --apply moves KMS-form source keys to a plaintext target; output has counts only", async () => {
    const subjects = await seedV1(2);
    const deps = { env: kmsSourceEnv, fetch: fakeKeyManager };

    const dry = capture();
    expect(await runKekRewrap({ argv: [], cwd: "/", out: dry.out }, deps)).toBe(0);
    const versions = await raw<Array<{ kek_version: number }>>`
      SELECT DISTINCT kek_version FROM kumiko_subject_keys`;
    expect(versions.map((r) => r.kek_version)).toEqual([1]);
    expect(dry.text()).toContain("rewrapped:      2");
    expect(dry.text()).toContain("skipped concurrent: 0");

    const applied = capture();
    expect(await runKekRewrap({ argv: ["--apply"], cwd: "/", out: applied.out }, deps)).toBe(0);
    await expectReadableUnderV2(subjects);

    for (const secret of SECRETS) {
      expect(dry.text()).not.toContain(secret);
      expect(applied.text()).not.toContain(secret);
    }
  });

  test("plaintext source to KMS-form target", async () => {
    const subjects = await seedV1(1);
    const deps = {
      env: {
        SUBJECT_KEYS_DATABASE_URL: DB_URL,
        SOURCE_PLATFORM_KEK: KEK_V1,
        SOURCE_PLATFORM_KEK_VERSION: "1",
        PLATFORM_KEK_CIPHERTEXT: `sealed:${KEK_V2}`,
        PLATFORM_KEK_KMS_KEY_ID: "target-key",
        PLATFORM_KEK_KMS_TOKEN: KMS_TOKEN,
        PLATFORM_KEK_VERSION: "2",
      },
      fetch: fakeKeyManager,
    };
    const run = capture();
    expect(await runKekRewrap({ argv: ["--apply"], cwd: "/", out: run.out }, deps)).toBe(0);
    await expectReadableUnderV2(subjects);
    for (const secret of SECRETS) expect(run.text()).not.toContain(secret);
  });

  test("a failing run exits 1 and prints no key", async () => {
    await seedV1(1);
    const run = capture();
    const code = await runKekRewrap(
      { argv: ["--apply"], cwd: "/", out: run.out },
      { env: { ...kmsSourceEnv, SOURCE_PLATFORM_KEK_VERSION: "2" }, fetch: fakeKeyManager },
    );
    expect(code).toBe(1);
    for (const secret of SECRETS) expect(run.text()).not.toContain(secret);
  });
});

describe("kumiko kek rewrap failures", () => {
  test("a wrong source KEK exits 1, prints the grouped reason and no key material", async () => {
    await seedV1(2);
    const wrong = Buffer.alloc(32, 9).toString("base64");
    const run = capture();
    const code = await runKekRewrap(
      { argv: ["--apply"], cwd: "/", out: run.out },
      {
        env: { ...kmsSourceEnv, SOURCE_PLATFORM_KEK_CIPHERTEXT: `sealed:${wrong}` },
        fetch: fakeKeyManager,
      },
    );
    expect(code).toBe(1);
    expect(run.text()).toContain("unwrap failed: 2");
    for (const secret of [...SECRETS, wrong]) expect(run.text()).not.toContain(secret);
  });

  test("a key-like value in SOURCE_PLATFORM_KEK_VERSION is not echoed", async () => {
    const run = capture();
    const code = await runKekRewrap(
      { argv: [], cwd: "/", out: run.out },
      { env: { ...kmsSourceEnv, SOURCE_PLATFORM_KEK_VERSION: KEK_V1 }, fetch: fakeKeyManager },
    );
    expect(code).toBe(1);
    expect(run.text()).toContain("PLATFORM_KEK_VERSION must be a positive integer");
    for (const secret of SECRETS) expect(run.text()).not.toContain(secret);
  });
});

describe("kumiko kek rewrap-blind-index-key", () => {
  test("prints only the new ciphertext", async () => {
    const run = capture();
    const code = await runKekRewrapBlindIndexKey(
      { argv: [], cwd: "/", out: run.out },
      {
        env: {
          SOURCE_KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: `sealed:${BLIND_INDEX_KEY}`,
          SOURCE_PLATFORM_KEK_KMS_KEY_ID: "source-key",
          SOURCE_PLATFORM_KEK_KMS_TOKEN: KMS_TOKEN,
          PLATFORM_KEK_KMS_KEY_ID: "target-key",
          PLATFORM_KEK_KMS_TOKEN: KMS_TOKEN,
        },
        fetch: fakeKeyManager,
      },
    );
    expect(code).toBe(0);
    expect(run.lines).toEqual([`sealed:${BLIND_INDEX_KEY}`]);
    expect(run.text()).not.toContain(KMS_TOKEN);
  });
});
