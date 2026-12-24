import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { type StoredEnvelope, tenantSecretsTable } from "../table.ts";
import { isInvalidSecretValueError } from "../write-gate.ts";
import { secretsForSuite } from "./declared-keys-feature.ts";

const roles = ["TenantAdmin", "SystemAdmin"];
const { stack, keys, onServer, set, setRefusal, remove, removeRefusal, list } = secretsForSuite({
  roles,
});
const PLAIN_KEY = keys.plain.name;
const URL_KEY = keys.systemOnlyUrl.name;

const UNKNOWN_KEY = { code: "not_found", i18nKey: "secrets.errors.unknownKey" };
const NOT_STORED = { code: "not_found", details: { entity: "tenant-secret" } };
const WRITE_DENIED = {
  code: "access_denied",
  i18nKey: "secrets.errors.writeDenied",
  details: { requiredRoles: ["SystemAdmin"] },
};
const INVALID_VALUE = { code: "validation_error", i18nKey: "secrets.errors.invalidValue" };

const storedRows = ({ tenantId }: SessionUser) =>
  selectMany<{ key: string; envelope: StoredEnvelope }>(stack.db, tenantSecretsTable, { tenantId });
const storedKeys = async (user: SessionUser) => (await storedRows(user)).map(({ key }) => key);
const eventsOf = ({ tenantId }: SessionUser) =>
  selectMany<{ type: string; aggregateType: string; aggregateId: string; payload: unknown }>(
    stack.db,
    eventsTable,
    { tenantId },
    { orderBy: { col: "id", direction: "asc" } },
  );

test("a secret is listed as a preview and stored encrypted until it is deleted", async () => {
  const admin = userOfNewTenant();
  const plaintext = "this-is-secret-value-xyz";
  await set(admin, PLAIN_KEY, plaintext);

  const listed = await list(admin);
  expect(listed).toMatchObject([{ key: PLAIN_KEY, kekVersion: 1 }]);
  expect(listed[0]?.redactedPreview).toMatch(/^thi•+$/);

  const [row] = await storedRows(admin);
  expect(row?.envelope.ciphertext).toBeTruthy();
  expect(row?.envelope.kekVersion).toBe(1);
  expect(JSON.stringify(row)).not.toContain(plaintext);
  expect(await onServer(admin.tenantId).plaintext(PLAIN_KEY)).toBe(plaintext);

  await remove(admin, PLAIN_KEY);
  expect(await list(admin)).toEqual([]);

  const events = await eventsOf(admin);
  expect(events.map(({ type }) => type)).toEqual([
    "tenant-secret.created",
    "tenant-secret.deleted",
  ]);
  expect(events.map(({ aggregateType }) => aggregateType)).toEqual([
    "tenant-secret",
    "tenant-secret",
  ]);
  expect(events[1]?.aggregateId).toBe(events[0]?.aggregateId);
  expect(JSON.stringify(events.map(({ payload }) => payload))).not.toContain(plaintext);
});

// Compliance exports filter by the literal type.
test("an audited read leaves an event that names the reader but not the value", async () => {
  const admin = userOfNewTenant();
  await onServer(admin.tenantId).set(PLAIN_KEY, "secret-value-xyz");
  const reader = { userId: admin.id, handlerName: "billing:write:charge" };
  const plaintext = await onServer(admin.tenantId).plaintext(PLAIN_KEY, reader);
  expect(plaintext).toBe("secret-value-xyz");

  const [, read] = await eventsOf(admin);
  expect(read?.type).toBe("secrets:event:read");
  expect(read?.payload).toEqual({ key: PLAIN_KEY, ...reader });
});

describe("which keys may be written", () => {
  test.each([
    ["an undeclared key", "never.declared"],
    ["the bare prefix of a namespace", keys.namespace.prefix],
    ["a key whose suffix breaks the namespace rule", keys.namespace.keyFor("Not Valid!")],
  ])("%s is unknown", async (_name, key) => {
    const admin = userOfNewTenant();
    expect(await setRefusal(admin, key)).toMatchObject(UNKNOWN_KEY);
    expect(await storedKeys(admin)).toEqual([]);
  });

  test("a key under a declared namespace is accepted", async () => {
    const admin = userOfNewTenant();
    const key = keys.namespace.keyFor("deploy-hook");
    await set(admin, key, "hook-token");
    expect(await storedKeys(admin)).toEqual([key]);
    await remove(admin, key);
    expect(await storedKeys(admin)).toEqual([]);
  });

  test.each([
    ["declared", keys.extra.name],
    ["undeclared", "never.declared"],
  ])("deleting a(n) %s key that holds nothing finds no secret", async (_name, key) => {
    expect(await removeRefusal(userOfNewTenant(), key)).toMatchObject(NOT_STORED);
  });

  test("a leftover of no feature is deletable by the tenant admin", async () => {
    const admin = userOfNewTenant();
    await onServer(admin.tenantId).set("incident-hook", "legacy-token");
    await remove(admin, "incident-hook");
    expect(await storedKeys(admin)).toEqual([]);
  });

  test("a leftover under the prefix of a mounted feature needs a system admin", async () => {
    const admin = userOfNewTenant();
    const key = "secrets-test:dropped.credential";
    await onServer(admin.tenantId).set(key, "feature-token");
    expect(await removeRefusal(admin, key)).toMatchObject(UNKNOWN_KEY);
    expect(await storedKeys(admin)).toEqual([key]);
    await remove(colleagueOf(admin, ["SystemAdmin"]), key);
    expect(await storedKeys(admin)).toEqual([]);
  });
});

test.each([
  ["key", keys.systemOnly.name],
  ["namespace", keys.systemOnlyNamespace.keyFor("deploy")],
])("a %s reserved for system admins is closed to the tenant admin", async (_name, key) => {
  const admin = userOfNewTenant();
  const systemAdmin = colleagueOf(admin, ["SystemAdmin"]);
  expect(await setRefusal(admin, key)).toMatchObject(WRITE_DENIED);
  expect(await storedKeys(admin)).toEqual([]);

  await set(systemAdmin, key, "operator-value");
  expect(await removeRefusal(admin, key)).toMatchObject(WRITE_DENIED);
  expect(await storedKeys(admin)).toEqual([key]);

  await remove(systemAdmin, key);
  expect(await storedKeys(admin)).toEqual([]);
});

describe("a value the key does not accept", () => {
  test("is refused, but only a permitted writer learns that it is invalid", async () => {
    const admin = userOfNewTenant();
    expect(await setRefusal(admin, URL_KEY, "not-a-url")).toMatchObject(WRITE_DENIED);
    const systemAdmin = colleagueOf(admin, ["SystemAdmin"]);
    expect(await setRefusal(systemAdmin, URL_KEY, "not-a-url")).toMatchObject(INVALID_VALUE);
    expect(await storedKeys(admin)).toEqual([]);
  });

  test("is refused by the server-side API too, without repeating it", async () => {
    const { tenantId } = userOfNewTenant();
    const server = onServer(tenantId);
    const error: unknown = await server
      .set(URL_KEY, "not-a-url")
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject(INVALID_VALUE);
    expect(`${error} ${JSON.stringify(error)}`).not.toContain("not-a-url");
    expect(isInvalidSecretValueError(error)).toBe(true);
    expect(await server.has(URL_KEY)).toBe(false);

    await server.set(URL_KEY, "https://example.com/hook");
    expect(await server.has(URL_KEY)).toBe(true);
  });

  test("is told apart from every other error", () => {
    expect(isInvalidSecretValueError(new ValidationError({ fields: [] }))).toBe(false);
    expect(isInvalidSecretValueError("secrets.errors.invalidValue")).toBe(false);
    expect(isInvalidSecretValueError(undefined)).toBe(false);
  });
});
