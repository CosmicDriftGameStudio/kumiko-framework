// A SystemAdmin works from a session in some tenant, while a system-scope value belongs to the
// system tenant. The rotation has to move such a value like any other one.

import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemConfig,
  createSystemUser,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { JobLogEntry } from "@cosmicdrift/kumiko-framework/jobs";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
  type EnvelopeCipher,
} from "@cosmicdrift/kumiko-framework/secrets";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createMutableMasterKeyProvider,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../feature.ts";
import { createConfigResolver } from "../resolver.ts";
import { configValueEntity, configValuesTable } from "../table.ts";
import { ConfigHandlers } from "../web/constants.ts";

const JOB = "config:job:reencrypt";
const PROJECTION_NAME = "config:projection:config-value-entity";
const KEY = "foreign-stream:config:secret-pass";
const operator = TestUsers.systemAdmin;

const V1 = { KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64") };
const V2 = { KUMIKO_SECRETS_MASTER_KEY_V2: randomBytes(32).toString("base64") };
const keyring = (currentVersion: "1" | "2", keys: Record<string, string>) =>
  createEnvMasterKeyProvider({
    env: { ...keys, KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: currentVersion },
  });
const v1Provider = keyring("1", V1);
const bothKeysProvider = keyring("2", { ...V1, ...V2 });
const v2OnlyProvider = keyring("2", V2);

const mutableProvider = createMutableMasterKeyProvider(v1Provider);
const cipher = createEnvelopeCipher(mutableProvider, {});
const v1Cipher = createEnvelopeCipher(v1Provider, {});
const v2OnlyResolver = createConfigResolver({ cipher: createEnvelopeCipher(v2OnlyProvider, {}) });

// Runs once, right before the next encrypt: inside the job that is between its scan and its write.
let beforeNextEncrypt: (() => Promise<void>) | undefined;
const interruptibleCipher: EnvelopeCipher = {
  decrypt: (stored, scope) => cipher.decrypt(stored, scope),
  encrypt: async (plaintext, scope) => {
    const interruption = beforeNextEncrypt;
    beforeNextEncrypt = undefined;
    await interruption?.();
    return cipher.encrypt(plaintext, scope);
  },
};

let runLogs: readonly JobLogEntry[] = [];

const keyDef = createSystemConfig("text", {
  encrypted: true,
  read: access.systemAdmin,
  write: access.systemAdmin,
});

const foreignStreamFeature = defineFeature("foreign-stream", (r) => {
  r.requires({ features: ["config"] });
  r.config({ keys: { "secret-pass": keyDef } });
});

const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), foreignStreamFeature],
  masterKeyProvider: mutableProvider,
  extraContext: {
    configResolver: createConfigResolver({ cipher }),
    configEncryption: interruptibleCipher,
  },
  jobs: {
    consumerLane: "worker",
    runLogger: () => ({
      onJobComplete: async (_jobName, _jobId, _duration, logs) => {
        runLogs = logs;
      },
    }),
  },
}));

const executor = createEventStoreExecutor(configValuesTable, configValueEntity, {
  entityName: "config-value",
});

const systemModeDb = () =>
  createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test stores system-scope config values as different actors",
  });

type StoredRow = { id: string; value: string };

async function storedRows(): Promise<readonly StoredRow[]> {
  return selectMany<StoredRow>(stack.db, configValuesTable, { key: KEY });
}

async function storedRow(): Promise<StoredRow> {
  const row = (await storedRows())[0];
  if (!row) throw new Error("no config row");
  return row;
}

const storedKekVersion = async () => JSON.parse((await storedRow()).value).kekVersion;

const readWithNewKeyOnly = () =>
  v2OnlyResolver.get(KEY, keyDef, SYSTEM_TENANT_ID, operator.id, stack.db);

const setAsOperator = (value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key: KEY, value, scope: "system" }, operator);

// The shape rows have that were set before the handler addressed the row's own stream.
async function storeUnderStreamOf(actor: SessionUser, plaintext: string): Promise<void> {
  const value = await v1Cipher.encrypt(JSON.stringify(plaintext), { tenantId: SYSTEM_TENANT_ID });
  const created = await executor.create(
    { key: KEY, value, tenantId: SYSTEM_TENANT_ID, userId: null },
    actor,
    systemModeDb(),
  );
  if (!created.isSuccess) throw new Error(`storing the value failed: ${created.error.code}`);
}

async function rebuild(): Promise<void> {
  const rebuilt = await rebuildProjection(PROJECTION_NAME, {
    db: stack.db,
    registry: stack.registry,
  });
  expect(rebuilt.eventsProcessed).toBeGreaterThan(0);
}

async function runJob() {
  runLogs = [];
  await stack.jobRunner?.dispatch(JOB, {});
  await stack.drainJobs();
  const summary = runLogs
    .map(({ message }) => /\[config:reencrypt\] complete: (\{[^}]*\})/.exec(message)?.[1])
    .find((match) => match !== undefined);
  if (!summary) throw new Error("job did not log a completion summary");
  return {
    result: JSON.parse(summary),
    warnings: runLogs
      .filter(({ level, message }) => level === "warn" && message.startsWith("[config:reencrypt]"))
      .map(({ message }) => message),
  };
}

beforeEach(async () => {
  beforeNextEncrypt = undefined;
  mutableProvider.replace(v1Provider);
  await resetTestTables(stack.db, [configValuesTable, eventsTable]);
});

describe("config KEK rotation of a system value set from another tenant", () => {
  test("a value the operator set from their own tenant moves to the new key", async () => {
    expect(operator.tenantId).not.toBe(SYSTEM_TENANT_ID);
    await setAsOperator("smtp-pass");
    expect(await storedKekVersion()).toBe(1);

    mutableProvider.replace(bothKeysProvider);
    const { result, warnings } = await runJob();

    expect(result).toEqual({ migrated: 1, failed: 0, alreadyCurrent: 0, stoppedReason: "done" });
    expect(warnings).toEqual([]);
    expect(await readWithNewKeyOnly()).toBe("smtp-pass");

    await rebuild();
    expect(await storedKekVersion()).toBe(2);
    expect(await readWithNewKeyOnly()).toBe("smtp-pass");
  });

  test("a value whose events already sit under the operator's tenant moves too", async () => {
    await storeUnderStreamOf(operator, "stored-before-the-fix");

    mutableProvider.replace(bothKeysProvider);
    const { result } = await runJob();

    expect(result).toEqual({ migrated: 1, failed: 0, alreadyCurrent: 0, stoppedReason: "done" });
    await rebuild();
    expect(await readWithNewKeyOnly()).toBe("stored-before-the-fix");

    await setAsOperator("changed-afterwards");
    await rebuild();
    expect(await readWithNewKeyOnly()).toBe("changed-afterwards");
  });

  test("the operator can reset a value whose events sit under their tenant", async () => {
    await storeUnderStreamOf(operator, "to-be-reset");

    await stack.http.writeOk(ConfigHandlers.reset, { key: KEY, scope: "system" }, operator);

    expect(await storedRows()).toEqual([]);
    await rebuild();
    expect(await storedRows()).toEqual([]);
  });
});

describe("config KEK rotation meets a write in flight", () => {
  test.each([
    ["set through the handler", () => setAsOperator("old-value")],
    ["stored under the operator's tenant", () => storeUnderStreamOf(operator, "old-value")],
  ] as const)("the operator's new value wins over the rotation (%s)", async (_label, store) => {
    await store();
    mutableProvider.replace(bothKeysProvider);
    beforeNextEncrypt = async () => {
      await setAsOperator("new-value");
    };

    const { result, warnings } = await runJob();

    expect(result).toEqual({ migrated: 0, failed: 0, alreadyCurrent: 1, stoppedReason: "done" });
    expect(warnings).toEqual([]);
    expect(await readWithNewKeyOnly()).toBe("new-value");
    await rebuild();
    expect(await readWithNewKeyOnly()).toBe("new-value");
  });

  test("a value reset meanwhile is no failure", async () => {
    await setAsOperator("old-value");
    mutableProvider.replace(bothKeysProvider);
    beforeNextEncrypt = async () => {
      await stack.http.writeOk(ConfigHandlers.reset, { key: KEY, scope: "system" }, operator);
    };

    const { result, warnings } = await runJob();

    expect(result).toEqual({ migrated: 0, failed: 0, alreadyCurrent: 0, stoppedReason: "done" });
    expect(warnings).toEqual([]);
    expect(await storedRows()).toEqual([]);
  });

  test("a value that is still under the old key after the conflict counts as failed", async () => {
    await setAsOperator("old-value");
    const before = await storedRow();
    const stillOldKey = await v1Cipher.encrypt(JSON.stringify("other-value"), {
      tenantId: SYSTEM_TENANT_ID,
    });
    mutableProvider.replace(bothKeysProvider);
    beforeNextEncrypt = async () => {
      const written = await executor.update(
        { id: before.id, changes: { value: stillOldKey } },
        createSystemUser(SYSTEM_TENANT_ID),
        systemModeDb(),
        { skipOptimisticLock: true },
      );
      if (!written.isSuccess) throw new Error(`concurrent write failed: ${written.error.code}`);
    };

    const { result, warnings } = await runJob();

    expect(result).toEqual({ migrated: 0, failed: 1, alreadyCurrent: 0, stoppedReason: "done" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(before.id);
    for (const secretText of [JSON.parse(stillOldKey).ciphertext, "old-value", "other-value"]) {
      expect(warnings[0]).not.toContain(secretText);
    }

    expect((await runJob()).result.migrated).toBe(1);
    expect(await readWithNewKeyOnly()).toBe("other-value");
  });
});
