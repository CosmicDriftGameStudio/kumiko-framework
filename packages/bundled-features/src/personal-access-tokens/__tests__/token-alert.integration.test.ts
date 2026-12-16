// The abuse alert on the real path: real tokens, the real cron job, real delivery, the inbox over
// HTTP. Admins get it in their own language with the token's name, and the log adds up to it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { InAppInboxResult } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { createAuditFeature } from "../../audit/feature.ts";
import { createTokenAudit, type TokenAudit } from "../../audit/index.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createDeliveryTestContext } from "../../delivery/testing.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantHandlers, TenantQueries } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { apiTokenEntity } from "../schema/api-token.ts";
import { PatHandlers, PatQueries } from "../web/constants.ts";

const tenantId = testTenantId(81);
const runId = Math.random().toString(36).slice(2, 10);

let stack: TestStack;
let audit: TokenAudit;
let helpers: ReturnType<typeof makeSessionHelpers>;
let german: SessionUser;
let english: SessionUser;

beforeAll(async () => {
  const cipher = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createAuthEmailPasswordFeature(),
      createAuditFeature(),
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine], write: [] } },
      }),
      createAuthFoundationFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      localeDe(),
    ],
    extraContext: (deps) => {
      const accessorFactory = createConfigAccessorFactory(deps.registry, resolver);
      return {
        ...createDeliveryTestContext(deps, {
          idempotencyRedis: deps.redis,
          tenantUserIdsQuery: TenantQueries.resolveUserIds,
          tenantConfigFor: (id) => {
            const systemUser = createSystemUser(id);
            return accessorFactory({
              user: { id: systemUser.id, tenantId: id },
              db: createTenantDb({ db: deps.db, tenantId: id }),
            });
          },
        }),
        configResolver: resolver,
        configEncryption: cipher,
        configAccessorFactory: accessorFactory,
      };
    },
    jobs: { consumerLane: "worker" },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
  });
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: tenantId, key: "alert-real", name: "alert-real" },
    createTestUser({
      id: "00000000-0000-4000-8000-0000000000aa",
      tenantId,
      roles: ["SystemAdmin"],
    }),
  );
  helpers = makeSessionHelpers(stack, tenantId);
  german = await adminWith("sabine", "de");
  english = await adminWith("sam", "en");
  audit = createTokenAudit({
    db: stack.unscopedDb,
    redis: stack.redis.redis,
    meter: stack.observability.meter,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

async function adminWith(name: string, locale: string): Promise<SessionUser> {
  const { userId } = await helpers.seedUser(`${name}-${runId}@alert.test`, "pw", {
    roles: ["Admin"],
  });
  await updateUserViaEventStore(stack.db, userId, { locale });
  return { id: userId, tenantId, roles: ["Admin"] };
}

async function mintToken(owner: SessionUser, name: string) {
  return stack.http.writeOk<{ id: string; token: string }>(
    PatHandlers.create,
    { name, scopes: ["tokens:read"] },
    { ...owner, signedInAt: Math.floor(Date.now() / 1000) },
  );
}

async function runAlertJob() {
  if (!stack.jobRunner) throw new Error("jobs not wired");
  await stack.jobRunner.dispatch("audit:job:token-alerts", {});
  await stack.drainJobs();
}

const inbox = (user: SessionUser) =>
  stack.http.queryOk<InAppInboxResult>("channel-in-app:query:inbox", {}, user);

describe("token abuse alert, real path", () => {
  test("names the token and its owner per language, links to the log of that token, and the log adds up", async () => {
    const name = `n8n ${runId}`;
    const minted = await mintToken(german, name);
    for (let i = 0; i < 25; i++) {
      await audit.recordTokenRejection({
        tenantId,
        userId: german.id,
        tokenId: minted.id,
        reason: "scope",
      });
    }
    await runAlertJob();

    const de = (await inbox(german)).rows.find((row) => row.title?.includes(name));
    expect(de?.title).toBe(`${name}: 21 Zugriffe abgelehnt`);
    expect(de?.body).toContain(`von sabine-${runId}`);
    expect(de?.body).toMatch(
      new RegExp(`^Es wurden keine Daten gelesen\\.\\nToken \\S+ von sabine-${runId}$`),
    );
    // The stored message carries the link, not only the rendered title.
    expect(de?.target).toEqual({
      screenId: "audit:screen:token-access",
      filter: { field: "tokenId", value: minted.id, label: name },
    });
    const en = (await inbox(english)).rows.find((row) => row.title?.includes(name));
    expect(en?.title).toBe(`${name}: 21 calls refused`);

    const log = await stack.http.queryOk<{
      rows: { refusals: number | null; rowCount: number | null }[];
    }>(AuditQueries.tokenAccess, { tokenId: minted.id }, german);
    const shown = log.rows.reduce((sum, row) => sum + (row.refusals ?? 0), 0);
    expect(shown).toBe(21);
    expect(log.rows.length).toBeLessThan(shown);
    // A refused call read nothing, and the log says so (the phone card drops empty values).
    expect(log.rows.every((row) => row.rowCount === 0)).toBe(true);
    expect(log.rows.every((row) => row.refusals !== null && row.refusals >= 1)).toBe(true);
  });

  test("a token that cannot be found still gets its warning, and the other warnings go out", async () => {
    const name = `known ${runId}`;
    const known = await mintToken(german, name);
    const goneId = crypto.randomUUID();
    for (const tokenId of [goneId, known.id]) {
      for (let i = 0; i < 25; i++) {
        await audit.recordTokenRejection({
          tenantId,
          userId: german.id,
          tokenId,
          reason: "scope",
        });
      }
    }
    await runAlertJob();

    const rows = (await inbox(german)).rows;
    expect(rows.find((row) => row.title?.includes(name))?.title).toBe(
      `${name}: 21 Zugriffe abgelehnt`,
    );
    const unknown = rows.find((row) => row.title?.includes(goneId.slice(0, 8)));
    expect(unknown?.title).toBe(`Unbekanntes Token ${goneId.slice(0, 8)}: 21 Zugriffe abgelehnt`);
    expect(unknown?.body).toContain("einem unbekannten Inhaber");
  });
});
