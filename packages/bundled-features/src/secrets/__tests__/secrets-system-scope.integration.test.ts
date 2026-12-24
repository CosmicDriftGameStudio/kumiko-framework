import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantSecretsTable } from "../table.ts";
import { SecretsQueries } from "../web/constants.ts";
import { secretsForSuite } from "./declared-keys-feature.ts";

const ADMIN_TOKEN = "kpat_secrets-system-admin";
const systemAdmin = userOfNewTenant(["SystemAdmin"]);
const tokenId = "00000000-0000-4000-8000-0000000000b1";
const pat = { tokenId, scopes: [], allowedQns: [SecretsQueries.list] };

const { stack, keys, onServer, set, setRefusal, remove, removeRefusal, list } = secretsForSuite(
  { roles: ["TenantAdmin", "SystemAdmin"] },
  {
    authConfig: {
      membershipQuery: "secrets:query:nonexistent",
      tokenVerifier: async (raw) => (raw === ADMIN_TOKEN ? { ...systemAdmin, pat } : null),
    },
  },
);
const VALUE = "platform-wide-secret-value";
const platformWide = { scope: "system" } as const;

const rowsOf = (tenantId: string) => selectMany(stack.db, tenantSecretsTable, { tenantId });

test("a system admin manages the platform-wide secrets from an ordinary tenant", async () => {
  const key = keys.plain.name;
  await set(systemAdmin, key, VALUE, platformWide);
  const stored = await rowsOf(SYSTEM_TENANT_ID);
  expect(stored).toMatchObject([{ key }]);
  expect(JSON.stringify(stored)).not.toContain(VALUE);
  expect(await rowsOf(systemAdmin.tenantId)).toEqual([]);

  const listed = await list(systemAdmin, platformWide);
  expect(listed).toMatchObject([{ key }]);
  expect(JSON.stringify(listed)).not.toContain(VALUE);
  expect(await list(systemAdmin)).toEqual([]);

  await remove(systemAdmin, key, platformWide);
  expect(await rowsOf(SYSTEM_TENANT_ID)).toEqual([]);
});

test("a tenant admin and the token of a system admin do not reach them", async () => {
  const key = keys.extra.name;
  await onServer(SYSTEM_TENANT_ID).set(key, VALUE);
  const admin = userOfNewTenant();
  const denied = { httpStatus: 403 };
  expect(await setRefusal(admin, key, "x", platformWide)).toMatchObject(denied);
  expect(await removeRefusal(admin, key, platformWide)).toMatchObject(denied);
  const refused = await stack.http.queryErr(SecretsQueries.list, platformWide, admin);
  expect(refused).toMatchObject(denied);

  const listByToken = (payload: object) =>
    stack.http.raw(
      "POST",
      "/api/query",
      { type: SecretsQueries.list, payload },
      {
        Authorization: `Bearer ${ADMIN_TOKEN}`,
      },
    );
  expect((await listByToken({})).status).toBe(200);
  expect((await listByToken(platformWide)).status).toBe(403);

  expect(await onServer(SYSTEM_TENANT_ID).plaintext(key)).toBe(VALUE);
});
