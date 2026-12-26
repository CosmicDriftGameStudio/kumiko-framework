// The release probe account: seeded by runProdApp from the env, signed in over real HTTP.

import { afterEach, describe, expect, test } from "bun:test";
import { seedAdminGuarded } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  apiTokenTable,
  createPersonalAccessTokensFeature,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import {
  createSessionsFeature,
  userSessionEntity,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import { templateResourceEntity } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { tenantEntity, tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userEntity, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import type { ProdAppHandle, RunProdAppOptions } from "../run-prod-app.ts";
import { bootSuite, get, widgetEntity } from "./boot-stage.ts";

const entities = [
  widgetEntity,
  userEntity,
  userSessionEntity,
  tenantEntity,
  templateResourceEntity,
];
const tables = { tenantMembershipsTable, configValuesTable };
const suite = bootSuite({ entities, tables: { ...tables, apiTokenTable } });
// Without the token table a password change fails inside its revocation hook.
const brokenSuite = bootSuite({ entities, tables });

const TENANT = { id: "00000000-0000-4000-8000-000000000320", key: "probe", name: "Probe" };
const OTHER = { id: "00000000-0000-4000-8000-000000000321" as TenantId, key: "other" };
// The suite shares one database, so every test probes with its own email.
const FIRST = "first-probe-password-0123456789abcdef";
const SECOND = "second-probe-password-0123456789abcdef";
const ROLES = ["User", "Editor"];

type Crypto = Pick<RunProdAppOptions, "kms" | "blindIndexKey" | "kmsMode">;
const plaintext = (): Crypto => ({
  kmsMode: { plaintextReason: "test: release probe seed, not crypto" },
});
// The tests share one database, so they share the keys its rows are encrypted with.
const kms = new InMemoryKmsAdapter();
const encrypted = (): Crypto => ({
  kms,
  blindIndexKey: Buffer.alloc(32, 14).toString("base64"),
});

const boot = (email: string, password: string, crypto = plaintext(), target = suite) =>
  target.bootProd({
    features: [
      createAuthFoundationFeature(),
      createPersonalAccessTokensFeature({ scopes: {} }),
      createSessionsFeature(),
    ],
    auth: { allowedOrigins: ["https://app.example.eu"] },
    ...crypto,
    trustedProxyHops: 1,
    seeds: { releaseProbeFromEnv: { tenant: TENANT, roles: ROLES } },
    env: { KUMIKO_RELEASE_PROBE_EMAIL: email, KUMIKO_RELEASE_PROBE_PASSWORD: password },
  });

// The login limit counts per client IP in Redis, across boots and runs.
const clientIp = () => `10.${[...crypto.getRandomValues(new Uint8Array(3))].join(".")}`;

async function login(app: ProdAppHandle, email: string, password: string) {
  const res = await get(app, "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": clientIp() },
    body: JSON.stringify({ email, password }),
  });
  const { token } = await res.json();
  return typeof token === "string" ? token : undefined;
}

const me = async (app: ProdAppHandle, token: string) =>
  (
    await get(app, "/api/query", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ type: "user:query:user:me", payload: {} }),
    })
  ).status;

const claimsOf = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString());

// Every boot records that the app started; only the other events come from the seed.
const eventCount = async (target = suite) =>
  (await storedEvents(target.db, {})).filter((event) => event.type !== "kumiko:system:app.started")
    .length;

const account = async (email: string) => {
  const [row] = await selectMany(suite.db, userTable, { email });
  return row;
};

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

describe.each<[string, () => Crypto]>([
  ["plaintext", plaintext],
  ["encrypted", encrypted],
])("seeds.releaseProbeFromEnv with %s PII", (mode, cryptoOf) => {
  test("seeds an account that signs in with exactly the given roles, once", async () => {
    const email = `first-${mode}@release-probe.example`;
    const crypto = cryptoOf();
    const first = await boot(email, FIRST, crypto);

    const token = (await login(first, email, FIRST)) ?? "";
    expect(claimsOf(token)).toMatchObject({ tenantId: TENANT.id, roles: ROLES });

    await suite.stopNow(first);
    const written = await eventCount();
    const second = await boot(email, FIRST, crypto);

    // The login above already happened, so only the boot can have added events.
    expect(await eventCount()).toBe(written);
    expect(await login(second, email, FIRST)).toBeDefined();
  });

  test("a changed password replaces the old one and ends the old sessions", async () => {
    const email = `rotate-${mode}@release-probe.example`;
    const crypto = cryptoOf();
    const first = await boot(email, FIRST, crypto);
    const oldToken = (await login(first, email, FIRST)) ?? "";
    expect(await me(first, oldToken)).toBe(200);
    await suite.stopNow(first);

    const second = await boot(email, SECOND, crypto);

    expect(await me(second, oldToken)).toBe(401);
    expect(await login(second, email, FIRST)).toBeUndefined();
    expect(await login(second, email, SECOND)).toBeDefined();
  });
});

describe("seeds.releaseProbeFromEnv", () => {
  test("a failing password change leaves the app running on the old password", async () => {
    const email = "broken@release-probe.example";
    await brokenSuite.stopNow(await boot(email, FIRST, plaintext(), brokenSuite));

    const app = await boot(email, SECOND, plaintext(), brokenSuite);

    expect(await login(app, email, FIRST)).toBeDefined();
    expect(await login(app, email, SECOND)).toBeUndefined();
  });

  test.each<[string, string, readonly string[], TenantId]>([
    ["a global role", "global@release-probe.example", ["SystemAdmin"], TENANT.id as TenantId],
    ["a membership in another tenant", "other@release-probe.example", [], OTHER.id],
    ["other roles in the same tenant", "same@release-probe.example", [], TENANT.id as TenantId],
  ])("leaves a foreign account with %s unchanged", async (_case, email, globalRoles, tenantId) => {
    await seedAdminGuarded(suite.db, {
      email,
      password: FIRST,
      displayName: "Someone",
      emailVerified: true,
      globalRoles,
      memberships: [{ tenantId, tenantKey: "k", tenantName: "n", roles: ["User"] }],
    });
    const before = await account(email);
    const written = await eventCount();

    const app = await boot(email, SECOND);

    expect((await account(email))?.["passwordHash"]).toBe(before?.["passwordHash"]);
    expect(await eventCount()).toBe(written);
    expect(await login(app, email, SECOND)).toBeUndefined();
    expect(await login(app, email, FIRST)).toBeDefined();
  });
});
