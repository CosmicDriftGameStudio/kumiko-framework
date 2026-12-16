import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { insertOne } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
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
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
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
import { hashPatToken, mintPatToken } from "../hash.ts";
import { createPatResolver } from "../resolver.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import { MCP_TOKEN_PREFIX, PatErrors, PatHandlers, PatQueries } from "../web/constants.ts";

const TENANT = testTenantId(1);
const scopes = { tokens: { label: "Tokens", read: [PatQueries.mine] } };

let stack: TestStack;
let sessions: ReturnType<typeof makeSessionHelpers>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes, kinds: ["mcp"] }),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature(),
      createAuthFoundationFeature(),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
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

async function actorFor(email: string): Promise<SessionUser> {
  const { userId } = await sessions.seedUser(email, "pw");
  return { id: userId, tenantId: TENANT, roles: ["User"] };
}

describe("personal-access-tokens kinds", () => {
  test("with kinds [mcp], creating an api token is refused with kind_not_allowed", async () => {
    const actor = await actorFor("kinds-create@example.com");
    const error = await stack.http.writeErr(
      PatHandlers.create,
      { name: "x", scopes: ["tokens:read"], kind: "api" },
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: PatErrors.kindNotAllowed, kind: "api" });
  });

  test("without a kind the only allowed kind is minted", async () => {
    const actor = await actorFor("kinds-default@example.com");
    const created = await stack.http.writeOk<{ token: string }>(
      PatHandlers.create,
      { name: "x", scopes: ["tokens:read"] },
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(created.token.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
  });

  test("a stored api token stops resolving once kinds leaves api out", async () => {
    const actor = await actorFor("kinds-resolve@example.com");
    const { raw, hash, prefix } = mintPatToken("api");
    await insertOne(stack.db, apiTokenTable, {
      id: generateId(),
      userId: actor.id,
      tenantId: TENANT,
      name: "legacy",
      tokenHash: hash,
      prefix,
      scopes: JSON.stringify(["tokens:read"]),
      createdAt: getTemporal().Now.instant(),
      kind: "api",
      expiresAt: getTemporal().Now.instant().add({ hours: 24 }),
      revokedAt: null,
      lastUsedAt: null,
    });
    expect(hashPatToken(raw)).toBe(hash);
    const deps = {
      db: stack.db,
      scopes,
      effectiveFeatures: () => new Set(["personal-access-tokens"]),
    };

    const open = await createPatResolver(deps)(raw);
    expect(open?.pat?.kind).toBe("api");
    const refusals: { tokenId: string; reason: string }[] = [];
    const narrowed = createPatResolver({
      ...deps,
      kinds: ["mcp"],
      onTokenRefused: (info) => {
        refusals.push({ tokenId: info.tokenId, reason: info.reason });
      },
    });
    expect(await narrowed(raw)).toBeNull();
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.reason).toBe("kind_not_allowed");
  });
});
