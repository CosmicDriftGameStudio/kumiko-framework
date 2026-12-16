// Load check for POST /api/mcp against a throw-away test stack: 10,000 rows, 20 calls per second
// for 5 minutes, p95 under 500 ms, no 5xx, one access-log row per call. Never point it at a real
// deployment: it creates users, tokens and rows. `--seconds <n>` shortens the run for a smoke test.
// Run: bun --preload @cosmicdrift/kumiko-testing/preload/temporal --preload @cosmicdrift/kumiko-testing/preload/env scripts/mcp-load.ts
import { randomBytes } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  createSystemUser,
  SYSTEM_TENANT_ID,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature } from "../packages/bundled-features/src/agent-tools/index.ts";
import { accessLogTable } from "../packages/bundled-features/src/audit/access-log.ts";
import { createAuditFeature } from "../packages/bundled-features/src/audit/feature.ts";
import { createAuthEmailPasswordFeature } from "../packages/bundled-features/src/auth-email-password/feature.ts";
import {
  createAuthFoundationFeature,
  resolveTokenVerifier,
} from "../packages/bundled-features/src/auth-foundation/index.ts";
import { MCP_ROW_BUDGET_PER_DAY_KEY } from "../packages/bundled-features/src/audit/web/constants.ts";
import { createConfigFeature } from "../packages/bundled-features/src/config/index.ts";
import { ConfigHandlers } from "../packages/bundled-features/src/config/web/constants.ts";
import { createConfigResolver } from "../packages/bundled-features/src/config/resolver.ts";
import { configValuesTable } from "../packages/bundled-features/src/config/table.ts";
import { createMcpServerFeature } from "../packages/bundled-features/src/mcp-server/feature.ts";
import { createPersonalAccessTokensFeature } from "../packages/bundled-features/src/personal-access-tokens/feature.ts";
import { apiTokenEntity } from "../packages/bundled-features/src/personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../packages/bundled-features/src/personal-access-tokens/web/constants.ts";
import { makeSessionHelpers } from "../packages/bundled-features/src/sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../packages/bundled-features/src/sessions/feature.ts";
import { userSessionEntity } from "../packages/bundled-features/src/sessions/schema/user-session.ts";
import { createTenantFeature } from "../packages/bundled-features/src/tenant/index.ts";
import { tenantMembershipsTable } from "../packages/bundled-features/src/tenant/membership-table.ts";
import { tenantEntity } from "../packages/bundled-features/src/tenant/schema/tenant.ts";
import { createUserFeature } from "../packages/bundled-features/src/user/feature.ts";
import { userEntity } from "../packages/bundled-features/src/user/schema/user.ts";

const ROWS = 10_000;
const CALLS_PER_SECOND = 20;
const P95_LIMIT_MS = 500;
const secondsFlag = process.argv.indexOf("--seconds");
const SECONDS = secondsFlag > -1 ? Number(process.argv[secondsFlag + 1]) : 300;
const TENANT = testTenantId(77);

const itemEntity = createEntity({
  name: "item",
  table: "mcp_load_items",
  fields: {
    title: createTextField({ required: true, searchable: true, filterable: true, personal: false, reason: "technical_reference" }),
  },
});
const loadFeature = defineFeature("load", (r) => {
  r.crud(itemEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
});

const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
const stack = await setupTestStack({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthEmailPasswordFeature(),
    createSessionsFeature(),
    createPersonalAccessTokensFeature({ kinds: ["mcp"], scopes: { items: { label: "Items", read: ["load:query:item:*"] } } }),
    createAuthFoundationFeature(),
    createAgentToolsFeature(),
    createAuditFeature(),
    loadFeature,
    createMcpServerFeature(),
  ],
  extraContext: {
    configResolver: createConfigResolver({ cipher: encryption }),
    configEncryption: encryption,
  },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: "auth-email-password:write:login",
    tokenVerifier: (raw: string) =>
      resolveTokenVerifier(
        {
          db: stack.db,
          redis: stack.redis.redis,
          registry: stack.registry,
          effectiveFeatures: () => new Set(["personal-access-tokens"]),
        },
        raw,
      ),
    // The load is one token; the production limit (120 per minute) would stop it.
    patRateLimiter: createInMemoryLoginRateLimiter(1_000_000, 60_000),
  },
});

try {
  for (const entity of [userEntity, tenantEntity, userSessionEntity, apiTokenEntity, itemEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  // One token makes 20 calls of up to 50 rows a second; the production budget of 10,000 rows a day would end the run.
  const budgetWrite = await stack.dispatcher.write(
    ConfigHandlers.set,
    { key: MCP_ROW_BUDGET_PER_DAY_KEY, value: 1_000_000_000, scope: "system" },
    createSystemUser(SYSTEM_TENANT_ID),
  );
  if (!budgetWrite.isSuccess) throw new Error(`could not raise the row budget: ${JSON.stringify(budgetWrite)}`);
  const helpers = makeSessionHelpers(stack, TENANT);
  const { userId } = await helpers.seedUser("load@example.test", "pw");
  const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
  const { token } = await stack.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "load", scopes: ["items:read"], kind: "mcp" },
    { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
  );

  console.log(`seeding ${ROWS} rows`);
  const WORKERS = 20;
  let next = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < ROWS) {
        const index = next++;
        await stack.http.writeOk("load:write:item:create", { title: `item ${index}` }, actor);
      }
    }),
  );

  const post = (body: unknown) =>
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const durations: number[] = [];
  let serverErrors = 0;
  let calls = 0;
  const pending: Promise<void>[] = [];
  const total = SECONDS * CALLS_PER_SECOND;
  console.log(`${total} calls, ${CALLS_PER_SECOND}/s`);
  const startedAt = performance.now();
  for (let index = 0; index < total; index += 1) {
    const wait = startedAt + (index * 1000) / CALLS_PER_SECOND - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    const body =
      index % 2 === 0
        ? { jsonrpc: "2.0", id: index, method: "tools/list" }
        : {
            jsonrpc: "2.0",
            id: index,
            method: "tools/call",
            params: { name: "list_item", arguments: { limit: 50 } },
          };
    calls += 1;
    pending.push(
      (async () => {
        const began = performance.now();
        const res = await post(body);
        await res.text();
        durations.push(performance.now() - began);
        if (res.status >= 500) serverErrors += 1;
      })(),
    );
  }
  await Promise.all(pending);

  durations.sort((a, b) => a - b);
  const p95 = durations[Math.floor(durations.length * 0.95)] ?? 0;
  const toolCalls = Math.floor(calls / 2);
  const logged = (await selectMany<{ action: string }>(stack.db, accessLogTable, { tenantId: TENANT })).filter(
    (row) => row.action.startsWith("load:query:item"),
  ).length;
  console.log(`p95 ${p95.toFixed(0)} ms, 5xx ${serverErrors}, tools/call ${toolCalls}, access-log rows ${logged}`);
  const failures: string[] = [];
  if (p95 >= P95_LIMIT_MS) failures.push(`p95 ${p95.toFixed(0)} ms is not under ${P95_LIMIT_MS} ms`);
  if (serverErrors > 0) failures.push(`${serverErrors} responses were 5xx`);
  if (logged !== toolCalls) failures.push(`${logged} access-log rows for ${toolCalls} tool calls`);
  if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
} finally {
  await stack.cleanup();
}
