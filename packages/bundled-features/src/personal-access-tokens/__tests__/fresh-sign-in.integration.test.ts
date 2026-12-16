import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { createAuditFeature } from "../../audit/index.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createMcpServerFeature } from "../../mcp-server/index.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { apiTokenEntity } from "../schema/api-token.ts";
import { PatErrors, PatHandlers, PatQueries } from "../web/constants.ts";

// Creating a token needs a sign-in from the last five minutes; the client signs in again on refusal.

const TENANT = testTenantId(1);
const ALL_FEATURES_ON: ReadonlySet<string> = new Set(["personal-access-tokens"]);
const scopes = {
  tokens: { label: "Tokens", read: [PatQueries.mine], write: [PatHandlers.create] },
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

type Rows = { readonly rows: readonly { id: string }[] };

let stack: TestStack;
let sessions: ReturnType<typeof makeSessionHelpers>;
let seq = 0;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes, kinds: ["api", "mcp"] }),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature(),
      createAuthFoundationFeature(),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            effectiveFeatures: () => ALL_FEATURES_ON,
            registry: stack.registry,
          },
          raw,
        ),
    },
  });
  sessions = makeSessionHelpers(stack, TENANT);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function actorFor(): Promise<SessionUser> {
  seq += 1;
  const { userId } = await sessions.seedUser(`fresh-${seq}@example.com`, "pw");
  return { id: userId, tenantId: TENANT, roles: ["User"] };
}

async function tokenCount(actor: SessionUser): Promise<number> {
  const { rows } = await stack.http.queryOk<Rows>(PatQueries.mine, {}, actor);
  return rows.length;
}

describe("PAT create needs a fresh sign-in", () => {
  test("a caller who just signed in gets a token", async () => {
    const actor = await actorFor();
    const created = await stack.http.writeOk<{ token: string }>(
      PatHandlers.create,
      { name: "fresh", scopes: ["tokens:read"], kind: "api" },
      { ...actor, signedInAt: nowSeconds() },
    );
    expect(created.token.length).toBeGreaterThan(0);
    expect(await tokenCount(actor)).toBe(1);
  });

  test("a sign-in 301 seconds old is refused with fresh_sign_in_required, no token", async () => {
    const actor = await actorFor();
    const err = await stack.http.writeErr(
      PatHandlers.create,
      { name: "stale", scopes: ["tokens:read"], kind: "api" },
      { ...actor, signedInAt: nowSeconds() - 301 },
    );
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({ reason: "fresh_sign_in_required" });
    expect(await tokenCount(actor)).toBe(0);
  });

  test("a session without a sign-in time is refused, no token", async () => {
    const actor = await actorFor();
    const err = await stack.http.writeErr(
      PatHandlers.create,
      { name: "unknown", scopes: ["tokens:read"], kind: "api" },
      actor,
    );
    expect(err.details).toMatchObject({ reason: "fresh_sign_in_required" });
    expect(await tokenCount(actor)).toBe(0);
  });

  test("an over-long lifetime is refused before the sign-in is checked", async () => {
    const actor = await actorFor();
    const err = await stack.http.writeErr(
      PatHandlers.create,
      { name: "long", scopes: ["tokens:read"], kind: "mcp", expiresInDays: 91 },
      actor,
    );
    expect(err.details).toMatchObject({ reason: PatErrors.mcpLifetimeTooLong });
  });

  test("a token cannot create a token", async () => {
    const actor = await actorFor();
    const { token } = await stack.http.writeOk<{ token: string }>(
      PatHandlers.create,
      { name: "first", scopes: ["tokens:read", "tokens:write"], kind: "api" },
      { ...actor, signedInAt: nowSeconds() },
    );
    const res = await sessions.authedPost("/api/write", token, {
      type: PatHandlers.create,
      payload: { name: "second", scopes: ["tokens:read"], kind: "api" },
    });
    expect(res.status).toBe(403);
    expect(await tokenCount(actor)).toBe(1);
  });
});
