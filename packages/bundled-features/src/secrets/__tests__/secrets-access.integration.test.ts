import { expect, test } from "bun:test";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { SecretsHandlers, SecretsQueries } from "../web/constants.ts";
import { secretsForSuite } from "./declared-keys-feature.ts";

type SecretsStage = ReturnType<typeof secretsForSuite>;

const byDefault = secretsForSuite();
const ownRoles = secretsForSuite({ roles: ["Admin"] });
const openToAll = secretsForSuite({
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
});

test.each<[string, string, SecretsStage]>([
  ["the default access", "TenantAdmin", byDefault],
  ["the app's own roles", "Admin", ownRoles],
  ["access open to all", "Viewer", openToAll],
])("with %s a %s sets, lists and deletes secrets", async (_name, role, secrets) => {
  const user = userOfNewTenant([role]);
  const key = secrets.keys.plain.name;
  await secrets.set(user, key, "shh");
  expect(await secrets.list(user)).toMatchObject([{ key }]);
  await secrets.remove(user, key);
  expect(await secrets.list(user)).toEqual([]);
});

test.each<[string, string, SecretsStage]>([
  ["the default access", "User", byDefault],
  ["the app's own roles", "TenantAdmin", ownRoles],
  ["the app's own roles", "SystemAdmin", ownRoles],
])("with %s a %s is turned away everywhere", async (_name, role, secrets) => {
  const user = userOfNewTenant([role]);
  const key = secrets.keys.plain.name;
  await secrets.onServer(user.tenantId).set(key, "shh");
  const denied = { code: "access_denied" };
  expect(await secrets.setRefusal(user, key)).toMatchObject(denied);
  expect(await secrets.removeRefusal(user, key)).toMatchObject(denied);
  const listed = await secrets.stack.http.queryErr(SecretsQueries.list, {}, user);
  expect(listed).toMatchObject(denied);
  expect(await secrets.onServer(user.tenantId).plaintext(key)).toBe("shh");
});

test("the system user of the server writes declared secrets whatever the app's roles", async () => {
  const { stack, keys, list } = ownRoles;
  const admin = userOfNewTenant(["Admin"]);
  const key = keys.plain.name;
  const write = (handler: string, payload: object) =>
    stack.dispatcher.write(handler, payload, createSystemUser(admin.tenantId, ["SystemAdmin"]));

  const undeclared = { key: "not-declared:secret:x", value: "x" };
  expect(await write(SecretsHandlers.set, undeclared)).toMatchObject({
    isSuccess: false,
    error: { i18nKey: "secrets.errors.unknownKey" },
  });
  expect((await write(SecretsHandlers.set, { key, value: "migrated" })).isSuccess).toBe(true);
  expect(await list(admin)).toMatchObject([{ key }]);
  expect((await write(SecretsHandlers.delete, { key })).isSuccess).toBe(true);
  expect(await list(admin)).toEqual([]);
});
