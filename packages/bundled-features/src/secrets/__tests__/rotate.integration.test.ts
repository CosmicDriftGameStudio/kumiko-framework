import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { JobLogEntry } from "@cosmicdrift/kumiko-framework/jobs";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvMasterKeyProvider,
  decodeStoredEnvelope,
  decryptValue,
  type MasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import {
  createMutableMasterKeyProvider,
  createTestMasterKeyProvider,
  emptyStackBeforeEachTest,
  runJob,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type StoredEnvelope, tenantSecretsTable } from "../table.ts";
import { secretsForSuite } from "./declared-keys-feature.ts";

const ROTATE_JOB = "secrets:job:rotate";
const PROJECTION = "secrets:projection:tenant-secret-entity";
const SECRETS = 20;

const newKey = () => randomBytes(32).toString("base64");
const [oldKey, rotatedKey] = [newKey(), newKey()];
const oldKeyring = createTestMasterKeyProvider(oldKey);
const rotatedKeyring = (keys: Record<string, string>) =>
  createEnvMasterKeyProvider({
    env: {
      ...keys,
      KUMIKO_SECRETS_MASTER_KEY_V2: rotatedKey,
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
    },
  });
const masterKeys = createMutableMasterKeyProvider(oldKeyring);

let jobLog: readonly JobLogEntry[] = [];
const { stack, onServer } = secretsForSuite(
  {},
  {
    jobs: {
      consumerLane: "worker",
      runLogger: () => ({
        onJobComplete: async (_name, _id, _duration, entries) => {
          jobLog = entries;
        },
      }),
    },
  },
  masterKeys,
);
emptyStackBeforeEachTest(stack);

const storedRows = () =>
  selectMany<{ id: string; key: string; envelope: StoredEnvelope; kekVersion: number }>(
    stack.db,
    tenantSecretsTable,
    {},
    { orderBy: { col: "key", direction: "asc" } },
  );

beforeEach(() => {
  masterKeys.replace(oldKeyring);
});
async function storeSecrets(): Promise<void> {
  const { tenantId } = userOfNewTenant();
  for (let index = 0; index < SECRETS; index++) {
    await onServer(tenantId).set(`test:secret:k-${index}`, `value of test:secret:k-${index}`);
  }
}

// Rows that fail are fetched again with every batch, so only the breaker ends such a run.
test.each([[1], [3], [25]])(
  "gives up after %i failures and leaves every secret as it was",
  async (maxFailures) => {
    await storeSecrets();
    const before = await storedRows();
    let attempts = 0;
    const unreachable: MasterKeyProvider = {
      ...rotatedKeyring({}),
      unwrapDek: async () => {
        attempts++;
        throw new Error("simulated KEK failure");
      },
    };
    masterKeys.replace(unreachable);

    await runJob(stack, ROTATE_JOB, { batchSize: 10, maxFailures });
    expect(attempts).toBe(maxFailures);
    const after = await storedRows();
    expect(after.map(({ kekVersion }) => kekVersion)).toEqual(Array(SECRETS).fill(1));
    expect(after).toEqual(before);
  },
);

test("rewraps every secret under the new key without encrypting it again", async () => {
  await storeSecrets();
  const ciphertexts = (await storedRows()).map(({ envelope }) => envelope.ciphertext);
  masterKeys.replace(rotatedKeyring({ KUMIKO_SECRETS_MASTER_KEY_V1: oldKey }));
  await runJob(stack, ROTATE_JOB, { batchSize: 10, maxFailures: 5 });

  const rotated = await storedRows();
  expect(rotated.map(({ kekVersion }) => kekVersion)).toEqual(Array(SECRETS).fill(2));
  expect(rotated.map(({ envelope }) => envelope.ciphertext)).toEqual(ciphertexts);
  // Knows the new key only: a row that merely claims version 2 fails here.
  const newKeyOnly = rotatedKeyring({});
  for (const { key, envelope } of rotated) {
    expect(await decryptValue(decodeStoredEnvelope(envelope), newKeyOnly)).toBe(`value of ${key}`);
  }

  // The rotation is in the events: a replay does not bring the old envelopes back.
  const { db, registry } = stack;
  const { eventsProcessed } = await rebuildProjection(PROJECTION, { db, registry });
  expect(eventsProcessed).toBe(2 * SECRETS);
  expect(await storedRows()).toEqual(rotated);
});

describe("a secret that changes after the job read it and before it writes the new wrap", () => {
  const KEY = "test:secret:raced";
  const newKeyring = rotatedKeyring({ KUMIKO_SECRETS_MASTER_KEY_V1: oldKey });

  /** Rotates one secret with `meanwhile` in between; returns what the job logged. */
  async function rotateDuring(
    meanwhile: (secret: ReturnType<typeof onServer>) => Promise<unknown>,
  ) {
    const secrets = onServer(userOfNewTenant().tenantId);
    await secrets.set(KEY, "old-value");
    // The change comes from outside the job, like a request that arrives while it runs.
    const reached = Promise.withResolvers<void>();
    const changed = Promise.withResolvers<void>();
    let firstWrap = true;
    masterKeys.replace({
      ...newKeyring,
      wrapDek: async (dek, scope) => {
        if (firstWrap) {
          firstWrap = false;
          reached.resolve();
          await changed.promise;
        }
        return newKeyring.wrapDek(dek, scope);
      },
    });
    const job = runJob(stack, ROTATE_JOB);
    await reached.promise;
    try {
      await meanwhile(secrets);
    } finally {
      changed.resolve();
    }
    await job;

    const messages = jobLog.filter(({ message }) => message.startsWith("[secrets:rotate]"));
    const summary = messages.find(({ message }) => message.includes("complete:"))?.message ?? "";
    const warnings = messages
      .filter(({ level }) => level === "warn")
      .map(({ message }) => message.split(" {")[0]);
    return { ...JSON.parse(summary.slice(summary.indexOf("{"))), warnings };
  }

  test("is no failure when it was set under the new key", async () => {
    const result = await rotateDuring((secret) => secret.set(KEY, "new-value"));
    expect(result).toMatchObject({ migrated: 0, failed: 0, warnings: [] });
    expect((await storedRows()).map(({ kekVersion }) => kekVersion)).toEqual([2]);
  });

  test("is no failure when it was deleted", async () => {
    const result = await rotateDuring((secret) => secret.remove(KEY));
    expect(result).toMatchObject({ migrated: 0, failed: 0, warnings: [] });
    expect(await storedRows()).toEqual([]);
  });

  test("counts as failed when it is still under the old key", async () => {
    const result = await rotateDuring(async (secret) => {
      masterKeys.replace(oldKeyring);
      await secret.set(KEY, "new-value");
      masterKeys.replace(newKeyring);
    });
    const [row] = await storedRows();
    expect(row?.kekVersion).toBe(1);
    expect(result).toMatchObject({ migrated: 0, failed: 1 });
    expect(result.warnings).toEqual([`[secrets:rotate] executor rejected row ${row?.id}`]);
  });
});
