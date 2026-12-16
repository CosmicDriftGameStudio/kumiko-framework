// The access log must fill on the enforcing pool (row-level security on, no tenant set): the MCP
// route runs before dispatch, so the audit scopes its own statements to the token's tenant.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createMcpServerFeature } from "../feature.ts";

const TENANT_A: TenantId = testTenantId(61);
const TENANT_B: TenantId = testTenantId(62);

const noteEntity = createEntity({
  name: "note",
  table: "mcp_audit_notes",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});

const notes = defineFeature("notes", (r) => {
  r.crud(noteEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
});

const ALL_FEATURES = new Set([
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "sessions",
  "personal-access-tokens",
  "auth-foundation",
  "agent-tools",
  "audit",
  "notes",
  "mcp-server",
]);

let stack: TestStack;
const tokens = new Map<TenantId, { token: string; actor: SessionUser }>();

async function mint(tenantId: TenantId, email: string) {
  const helpers = makeSessionHelpers(stack, tenantId);
  const { userId } = await helpers.seedUser(email, "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const res = await stack.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["notes:read"], kind: "mcp" },
    actor,
  );
  tokens.set(tenantId, { token: res.token, actor });
}

function post(token: string, body: unknown, headers: Record<string, string> = {}) {
  return stack.app.request("/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const callList = (token: string, headers: Record<string, string> = {}) =>
  post(
    token,
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_note", arguments: {} } },
    headers,
  );

// The system pool sees every tenant's rows; the enforced pool only what its tenant scope allows.
const allRows = () =>
  selectMany<{
    tenantId: string;
    subjectId: string;
    action: string;
    details: Record<string, unknown>;
  }>(stack.db, accessLogTable, {});

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    rowLevelSecurity: "on",
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        kinds: ["api", "mcp"],
        scopes: { notes: { label: "Notes", read: ["notes:query:note:*"] } },
      }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      notes,
      createMcpServerFeature({ originAllowlist: ["https://app.example.com"] }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    effectiveFeatures: () => ALL_FEATURES,
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: "auth-email-password:write:login",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: () => ALL_FEATURES,
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(120, 60_000),
    },
  });
  for (const entity of [userEntity, tenantEntity, userSessionEntity, apiTokenEntity, noteEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  await mint(TENANT_A, "a@audit.test");
  await mint(TENANT_B, "b@audit.test");
  const a = tokens.get(TENANT_A);
  if (!a) throw new Error("no token for A");
  await stack.http.writeOk("notes:write:note:create", { title: "one" }, a.actor);
  await stack.http.writeOk("notes:write:note:create", { title: "two" }, a.actor);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("token access log on the enforcing pool", () => {
  test("one MCP call writes exactly one access row with token, tool and row count", async () => {
    const a = tokens.get(TENANT_A);
    if (!a) throw new Error("no token for A");
    const res = await callList(a.token);
    expect(res.status).toBe(200);
    const rows = (await allRows()).filter(
      (r) => r.tenantId === TENANT_A && r.action.startsWith("notes:query:note"),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.subjectId.length).toBeGreaterThan(0);
    expect(rows[0]?.action).toContain("list");
    expect(rows[0]?.details["rowCount"]).toBe(2);
    expect(rows[0]?.details["outcome"]).toBe("ok");
  });

  test("a refused call writes one rejection row", async () => {
    const a = tokens.get(TENANT_A);
    if (!a) throw new Error("no token for A");
    const res = await callList(a.token, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    const rows = (await allRows()).filter(
      (r) => r.tenantId === TENANT_A && r.action === "rejected",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.details).toMatchObject({ outcome: "rejected", reason: "origin" });
  });

  test("tenant B sees nothing of tenant A", async () => {
    const b = tokens.get(TENANT_B);
    if (!b) throw new Error("no token for B");
    await callList(b.token);
    const seenByB = await runInRowLevelSecurityScope(tenantRowLevelSecurityScope(TENANT_B), () =>
      selectMany<{ tenantId: string }>(stack.unscopedDb, accessLogTable, {}),
    );
    expect(seenByB.length).toBeGreaterThan(0);
    expect(seenByB.every((r) => r.tenantId === TENANT_B)).toBe(true);
  });
});
