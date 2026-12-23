// Feature-level integration test for secrets. Pins that the CRUD handlers
// actually encrypt end-to-end: set stores an envelope (no plaintext), list
// returns the redactedPreview only, get decrypts back. The sample
// (samples/secrets-demo) shows the broader rotation + cross-feature flow;
// this test covers just the feature's own handlers.

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEnvMasterKeyProvider,
  type MasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createSecretsFeature } from "../feature.ts";
import { createSecretsContext } from "../secrets-context.ts";
import { type StoredEnvelope, tenantSecretsTable } from "../table.ts";
import { SecretsHandlers, SecretsQueries } from "../web/constants.ts";
import { createDeclaredKeysFeature } from "./declared-keys-feature.ts";

const admin = createTestUser({
  id: "00000000-0000-4000-8000-000000000010",
  tenantId: "00000000-0000-4000-8000-000000000001",
  roles: ["TenantAdmin"],
});

const systemAdmin = createTestUser({
  id: "00000000-0000-4000-8000-000000000011",
  tenantId: admin.tenantId,
  roles: ["SystemAdmin"],
});

const declared = createDeclaredKeysFeature();
const PLAIN_KEY = declared.keys.plain.name;
const SYSTEM_ONLY_KEY = declared.keys.systemOnly.name;

let secretsContext: ReturnType<typeof createSecretsContext>;

const stack = setupTestStackForSuite(() => {
  const provider: MasterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });

  return {
    features: [createSecretsFeature({ roles: ["TenantAdmin", "SystemAdmin"] }), declared.feature],
    extraContext: ({ db, registry }) => {
      secretsContext = createSecretsContext({
        db,
        masterKeyProvider: provider,
        registry: registry,
      });
      return { secrets: secretsContext };
    },
  };
});

type Actor = typeof admin;

const setSecret = (key: string, value: string, user: Actor = admin) =>
  stack.http.writeOk(SecretsHandlers.set, { key, value }, user);
const deleteSecret = (key: string, user: Actor = admin) =>
  stack.http.writeOk(SecretsHandlers.delete, { key }, user);
const setErr = (key: string, user: Actor = admin) =>
  stack.http.writeErr(SecretsHandlers.set, { key, value: "x" }, user);
const deleteErr = (key: string) => stack.http.writeErr(SecretsHandlers.delete, { key }, admin);
const rowsFor = (key: string) =>
  selectMany(stack.db, tenantSecretsTable, { tenantId: admin.tenantId, key });
const listKeys = <Row extends { key: string }>() =>
  stack.http.queryOk<Row[]>(SecretsQueries.list, {}, admin);

type WriteErr = Awaited<ReturnType<typeof setErr>>;

function expectUnknownKey(err: WriteErr): void {
  expect(err.code).toBe("not_found");
  expect(err.i18nKey).toBe("secrets.errors.unknownKey");
}

function expectWriteDenied(err: WriteErr): void {
  expect(err.code).toBe("access_denied");
  expect(err.i18nKey).toBe("secrets.errors.writeDenied");
}

function expectSecretNotFound(err: WriteErr): void {
  expect(err.code).toBe("not_found");
  expect(err.details).toMatchObject({ entity: "tenant-secret" });
}

describe("secrets feature — CRUD round-trip", () => {
  test("set + list + delete over HTTP", async () => {
    const plaintext = "this-is-secret-value-xyz";
    await setSecret(PLAIN_KEY, plaintext);

    // preview only, never plaintext
    const list = await listKeys<{
      key: string;
      redactedPreview: string | null;
      kekVersion: number;
    }>();
    const row = list.find((r) => r.key === PLAIN_KEY);
    expect(row).toBeDefined();
    expect(row?.redactedPreview).not.toBe(plaintext);
    expect(row?.kekVersion).toBe(1);

    // DB row holds an envelope, no plaintext
    const [dbRow] = await rowsFor(PLAIN_KEY);
    if (!dbRow) throw new Error("row missing");
    const env = dbRow["envelope"] as StoredEnvelope;
    expect(env.ciphertext).toBeTruthy();
    expect(env.kekVersion).toBe(1);
    expect(JSON.stringify(dbRow)).not.toContain(plaintext);

    await deleteSecret(PLAIN_KEY);
    const afterDelete = await listKeys();
    expect(afterDelete.some((r) => r.key === PLAIN_KEY)).toBe(false);
  });

  test("delete of a declared key that was never set returns tenant-secret not_found", async () => {
    expectSecretNotFound(await deleteErr(declared.keys.extra.name));
  });

  test("non-TenantAdmin cannot set", async () => {
    const user = createTestUser({
      id: "00000000-0000-4000-8000-000000000099",
      tenantId: admin.tenantId,
      roles: ["User"],
    });
    const err = await setErr(PLAIN_KEY, user);
    expect(err.code).toBe("access_denied");
  });
});

describe("secrets feature — only declared keys are writable", () => {
  test("set with an undeclared key is rejected as unknown", async () => {
    expectUnknownKey(await setErr("never.declared"));
    expect(await rowsFor("never.declared")).toHaveLength(0);
  });

  test("delete of an undeclared key that was never stored is a plain not_found", async () => {
    expectSecretNotFound(await deleteErr("never.declared"));
  });

  test("a legacy row under an undeclared key stays deletable for TenantAdmin", async () => {
    const legacyKey = "incident-hook";
    await secretsContext.set(admin.tenantId, legacyKey, "legacy-token");

    await deleteSecret(legacyKey);

    expect(await rowsFor(legacyKey)).toHaveLength(0);
  });

  test("delete of an undeclared key under a mounted feature prefix is rejected as unknown", async () => {
    const featureOwnedKey = "secrets-test:internal.credential.abc";
    await secretsContext.set(admin.tenantId, featureOwnedKey, "feature-token");

    expectUnknownKey(await deleteErr(featureOwnedKey));

    expect(await rowsFor(featureOwnedKey)).toHaveLength(1);
  });

  test("SystemAdmin can delete a since-undeclared key under a mounted feature prefix", async () => {
    const featureOwnedKey = "secrets-test:dropped.credential";
    await secretsContext.set(admin.tenantId, featureOwnedKey, "feature-token");

    await deleteSecret(featureOwnedKey, systemAdmin);

    expect(await rowsFor(featureOwnedKey)).toHaveLength(0);
  });

  test("a declared key without writeRoles stays writable for TenantAdmin", async () => {
    await setSecret(PLAIN_KEY, "plain-value");
    await deleteSecret(PLAIN_KEY);
  });
});

describe("secrets feature — declared namespaces", () => {
  test("a valid key under the namespace is accepted for TenantAdmin", async () => {
    const key = declared.keys.namespace.keyFor("deploy-hook");
    await setSecret(key, "hook-token");
    await deleteSecret(key);
  });

  test.each([
    ["the bare prefix", declared.keys.namespace.prefix],
    ["a key whose suffix fails the namespace rule", declared.keys.namespace.keyFor("Not Valid!")],
  ])("%s is rejected as unknown", async (_name, key) => {
    expectUnknownKey(await setErr(key));
  });
});

describe("secrets feature — namespace writeRoles", () => {
  const operatorKey = declared.keys.systemOnlyNamespace.keyFor("deploy");

  test("TenantAdmin cannot set under a namespace restricted to SystemAdmin", async () => {
    const err = await setErr(operatorKey);
    expectWriteDenied(err);
    expect(err.details).toMatchObject({ requiredRoles: ["SystemAdmin"] });
  });

  test("TenantAdmin cannot delete under a namespace restricted to SystemAdmin, SystemAdmin can", async () => {
    await setSecret(operatorKey, "operator-value", systemAdmin);
    expectWriteDenied(await deleteErr(operatorKey));

    await deleteSecret(operatorKey, systemAdmin);
    expect(await rowsFor(operatorKey)).toHaveLength(0);
  });
});

describe("secrets feature — per-key writeRoles", () => {
  test("TenantAdmin cannot set a key restricted to SystemAdmin", async () => {
    const err = await setErr(SYSTEM_ONLY_KEY);
    expectWriteDenied(err);
    expect(err.details).toMatchObject({ requiredRoles: ["SystemAdmin"] });
  });

  test("TenantAdmin cannot delete a key restricted to SystemAdmin", async () => {
    await setSecret(SYSTEM_ONLY_KEY, "operator-value", systemAdmin);
    expectWriteDenied(await deleteErr(SYSTEM_ONLY_KEY));

    expect(await rowsFor(SYSTEM_ONLY_KEY)).toHaveLength(1);
    await deleteSecret(SYSTEM_ONLY_KEY, systemAdmin);
  });

  test("SystemAdmin can set and delete a key restricted to SystemAdmin", async () => {
    await setSecret(SYSTEM_ONLY_KEY, "operator-value", systemAdmin);
    await deleteSecret(SYSTEM_ONLY_KEY, systemAdmin);
  });
});
