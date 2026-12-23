import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemConfig,
  createSystemUser,
  createTenantConfig,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { JobLogEntry } from "@cosmicdrift/kumiko-framework/jobs";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
  type EnvelopeCipher,
} from "@cosmicdrift/kumiko-framework/secrets";
import {
  createMutableMasterKeyProvider,
  emptyStackBeforeEachTest,
  runJob,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigResolver } from "../resolver.ts";
import { configValueEntity, configValuesTable } from "../table.ts";
import { configStackForSuite, newAdmin, newSystemAdmin } from "./config-stage.ts";

const PROJECTION = "config:projection:config-value-entity";
const PLATFORM_PASS = "rotated:config:platform-pass";
const TENANT_PASS = "rotated:config:tenant-pass";

const rotated = defineFeature("rotated", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      platformPass: createSystemConfig("text", {
        encrypted: true,
        read: access.systemAdmin,
        write: access.systemAdmin,
      }),
      tenantPass: createTenantConfig("text", {
        encrypted: true,
        read: access.admin,
        write: access.admin,
      }),
    },
  });
});

const oldKey = { KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64") };
const newKey = { KUMIKO_SECRETS_MASTER_KEY_V2: randomBytes(32).toString("base64") };
const keyring = (currentVersion: "1" | "2", keys: Record<string, string>) =>
  createEnvMasterKeyProvider({
    env: { ...keys, KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: currentVersion },
  });
const beforeRotation = keyring("1", oldKey);
const masterKeyProvider = createMutableMasterKeyProvider(beforeRotation);
const rotateMasterKey = () => masterKeyProvider.replace(keyring("2", { ...oldKey, ...newKey }));
const oldKeyCipher = createEnvelopeCipher(beforeRotation, {});
const newKeyOnly = createConfigResolver({
  cipher: createEnvelopeCipher(keyring("2", newKey), {}),
});

// Runs once, right before the next encrypt: inside the job that is between its scan and its write.
let beforeNextEncrypt: (() => Promise<unknown>) | undefined;
const envelopes = createEnvelopeCipher(masterKeyProvider, {});
const cipher: EnvelopeCipher = {
  decrypt: envelopes.decrypt,
  encrypt: async (plaintext, scope) => {
    const interruption = beforeNextEncrypt;
    beforeNextEncrypt = undefined;
    await interruption?.();
    return envelopes.encrypt(plaintext, scope);
  },
};

let jobLog: readonly JobLogEntry[] = [];
const { stack, set, reset, read, storedRows } = configStackForSuite([rotated], {
  masterKeyProvider,
  cipher,
  jobs: {
    consumerLane: "worker",
    runLogger: () => ({
      onJobComplete: async (_name, _id, _duration, entries) => {
        jobLog = entries;
      },
    }),
  },
});
emptyStackBeforeEachTest(stack);
beforeEach(() => {
  beforeNextEncrypt = undefined;
  masterKeyProvider.replace(beforeRotation);
});

/** Works from a tenant of their own, while a system value belongs to the system tenant. */
const operator = newSystemAdmin();

const executor = createEventStoreExecutor(configValuesTable, configValueEntity, {
  entityName: "config-value",
});
const systemDb = () =>
  createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test stores system-scope config values as different actors",
  });

async function store(actor: SessionUser, key: string, value: string): Promise<void> {
  const row = { key, value, tenantId: SYSTEM_TENANT_ID, userId: null };
  const created = await executor.create(row, actor, systemDb());
  if (!created.isSuccess) throw new Error(`storing the value failed: ${created.error.code}`);
}
const underOldKey = (plaintext: string) =>
  oldKeyCipher.encrypt(JSON.stringify(plaintext), { tenantId: SYSTEM_TENANT_ID });

/** The shape of rows set before the handler wrote to the stream of the tenant a value belongs to. */
const setBeforeTheFix = async (plaintext: string) =>
  store(operator, PLATFORM_PASS, await underOldKey(plaintext));

const kekVersions = async (key: string) =>
  (await storedRows({ key })).map(({ value }) => JSON.parse(value).kekVersion);

/** Runs the job and returns its logged summary and warnings. */
async function rotate() {
  jobLog = [];
  await runJob(stack, "config:job:reencrypt");
  const [, summary] =
    jobLog
      .map(({ message }) => /^\[config:reencrypt\] complete: (\{.*\})/.exec(message))
      .find((match) => match !== null) ?? [];
  if (!summary) throw new Error("the job logged no summary");
  const warnings = jobLog
    .filter(({ level, message }) => level === "warn" && message.startsWith("[config:reencrypt]"))
    .map(({ message }) => message);
  return { ...JSON.parse(summary), warnings };
}
const DONE = { migrated: 0, failed: 0, alreadyCurrent: 0, stoppedReason: "done", warnings: [] };

// The events hold ciphertext: a rotation that only touched the row would be undone by a rebuild.
async function rebuildConfigValues() {
  // Rebuilding an unknown projection would silently do nothing.
  expect(stack.registry.getAllProjections().has(PROJECTION)).toBe(true);
  const { db, registry } = stack;
  const { eventsProcessed } = await rebuildProjection(PROJECTION, { db, registry });
  expect(eventsProcessed).toBeGreaterThan(0);
}
async function expectUnderNewKey(plaintext: string) {
  expect(await read(operator, PLATFORM_PASS, newKeyOnly)).toBe(plaintext);
  await rebuildConfigValues();
  expect(await kekVersions(PLATFORM_PASS)).toEqual([2]);
  expect(await read(operator, PLATFORM_PASS, newKeyOnly)).toBe(plaintext);
}

const SET_BY_OPERATOR = [
  ["set through the handler", (value: string) => set(operator, PLATFORM_PASS, value)],
  ["stored under the operator's tenant", setBeforeTheFix],
] as const;

describe("the config re-encryption job", () => {
  test.each(SET_BY_OPERATOR)("moves a system value %s to the new key", async (_how, setValue) => {
    expect(operator.tenantId).not.toBe(SYSTEM_TENANT_ID);
    await setValue("smtp-pass");
    expect(await kekVersions(PLATFORM_PASS)).toEqual([1]);

    rotateMasterKey();
    expect(await rotate()).toEqual({ ...DONE, migrated: 1 });
    await expectUnderNewKey("smtp-pass");

    await set(operator, PLATFORM_PASS, "changed-afterwards");
    await expectUnderNewKey("changed-afterwards");
  });

  test("the operator can reset a value stored under their own tenant", async () => {
    await setBeforeTheFix("to-be-reset");
    await reset(operator, PLATFORM_PASS);
    expect(await storedRows({ key: PLATFORM_PASS })).toEqual([]);
    await rebuildConfigValues();
    expect(await storedRows({ key: PLATFORM_PASS })).toEqual([]);
  });

  // A systemDb bound to one tenant would fail the rows of all others through assertRowsTenant.
  test("rewraps the values of every tenant", async () => {
    const [one, other] = [newAdmin(), newAdmin()];
    await set(one, TENANT_PASS, "secret-of-one");
    await set(other, TENANT_PASS, "secret-of-other");
    expect(await kekVersions(TENANT_PASS)).toEqual([1, 1]);

    rotateMasterKey();
    expect(await rotate()).toEqual({ ...DONE, migrated: 2 });
    expect(await read(one, TENANT_PASS, newKeyOnly)).toBe("secret-of-one");
    expect(await read(other, TENANT_PASS, newKeyOnly)).toBe("secret-of-other");
  });

  test("counts an unreadable value as failed, never as current, and leaves it alone", async () => {
    const garbage = "not-json-and-not-an-envelope";
    await set(operator, PLATFORM_PASS, "readable");
    await store(createSystemUser(SYSTEM_TENANT_ID), TENANT_PASS, garbage);

    const { warnings, ...result } = await rotate();
    expect(result).toMatchObject({ alreadyCurrent: 1, migrated: 0, failed: 1 });
    expect(warnings.join("\n")).toContain("not a current-cipher envelope");
    expect(await storedRows({ key: TENANT_PASS })).toMatchObject([{ value: garbage }]);
  });
});

describe("a write that lands while the job runs", () => {
  test.each(SET_BY_OPERATOR)("wins over the rotation of a value %s", async (_how, setValue) => {
    await setValue("before-the-race");
    rotateMasterKey();
    beforeNextEncrypt = () => set(operator, PLATFORM_PASS, "written-meanwhile");

    expect(await rotate()).toEqual({ ...DONE, alreadyCurrent: 1 });
    await expectUnderNewKey("written-meanwhile");
  });

  test("is no failure when it resets the value", async () => {
    await set(operator, PLATFORM_PASS, "before-the-race");
    rotateMasterKey();
    beforeNextEncrypt = () => reset(operator, PLATFORM_PASS);

    expect(await rotate()).toEqual(DONE);
    expect(await storedRows({ key: PLATFORM_PASS })).toEqual([]);
  });

  test("counts as failed when it leaves the value under the old key", async () => {
    await set(operator, PLATFORM_PASS, "before-the-race");
    const id = (await storedRows({ key: PLATFORM_PASS }))[0]?.id ?? "no row";
    const value = await underOldKey("other-value");
    rotateMasterKey();
    beforeNextEncrypt = async () => {
      const actor = createSystemUser(SYSTEM_TENANT_ID);
      const written = await executor.update({ id, changes: { value } }, actor, systemDb(), {
        skipOptimisticLock: true,
      });
      expect(written.isSuccess).toBe(true);
    };

    const { warnings, ...result } = await rotate();
    expect({ ...result, warnings: [] }).toEqual({ ...DONE, failed: 1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(id);
    for (const secret of [JSON.parse(value).ciphertext, "before-the-race", "other-value"]) {
      expect(warnings[0]).not.toContain(secret);
    }

    expect(await rotate()).toEqual({ ...DONE, migrated: 1 });
    await expectUnderNewKey("other-value");
  });
});
