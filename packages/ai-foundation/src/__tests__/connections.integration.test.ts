// AI connections end to end, real HTTP: what a tenant may and may not do with platform
// connections, that no key ever appears in a response, which connections serve which job, the
// platform-model allow-list on every path.
// Only the provider is a stand-in (the metered test adapter records the route it is built with).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  type SecretsContext,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiFoundationFeature } from "../feature.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { useLoopbackEndpointOptIn } from "../testing.ts";
import {
  connectOwnKey,
  meteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  PLATFORM_OPENAI_COMPAT,
  PLATFORM_OPENAI_COMPAT_KEY_QN,
  probeFeature,
  providerState,
  resetProviderState,
  TENANT_KEY,
  TEXT_CONNECTION_QN,
} from "./metering-test-fixtures.ts";

const CHAT = "test-metering-probe:write:chat";
const CHAT_WITH = "test-metering-probe:write:chat-with";
const BLOCKED_MODEL_ONLY = ["only-this-one"];
const CREATE = "ai-foundation:write:ai-connection:create";
const UPDATE = "ai-foundation:write:ai-connection:update";
const DELETE = "ai-foundation:write:ai-connection:delete";

let stack: TestStack;
let secrets: SecretsContext;
let allowedOnPlatform: readonly string[] | undefined;
const activeTenants: readonly string[] = [];

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;

const systemAdmin = TestUsers.systemAdmin;
const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const DETAIL = "ai-foundation:query:ai-connection:detail";
type ConnectionDetail = { id: string; version: number; apiKey: true | null } | null;

const detailOf = (id: string, user: SessionUser) =>
  stack.http.queryOk<ConnectionDetail>(DETAIL, { id }, user);

async function updatePayload(id: string, changes: Record<string, unknown>, user: SessionUser) {
  const current = await detailOf(id, user);
  return { id, version: current?.version ?? 1, changes };
}

const setSystem = (key: string, value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({ resolvePlatformModels: () => allowedOnPlatform }),
      meteredProviderFeature,
      probeFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [...activeTenants] },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      secrets = createSecretsContext({ db, registry, masterKeyProvider });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets,
      };
    },
  });
  await setSystem(PLATFORM_ANTHROPIC_KEY_QN, PLATFORM_KEY);
  await setSystem(PLATFORM_OPENAI_COMPAT_KEY_QN, PLATFORM_KEY);
  // Prompts naming a platform connection run on the operator's standard text model.
  await setSystem(TEXT_CONNECTION_QN, PLATFORM_ANTHROPIC);
  await setSystem("ai-foundation:config:text-model", "metered-test");
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  resetProviderState();
  allowedOnPlatform = undefined;
});

useLoopbackEndpointOptIn();

describe("platform connections", () => {
  test("a tenant sees them next to its own, marked as platform", async () => {
    const own = await connectOwnKey(stack, adminOf(1));
    const list = await stack.http.queryOk<{ rows: { id: string; isPlatform: boolean }[] }>(
      "ai-foundation:query:list-connections",
      {},
      adminOf(1),
    );
    const byId = new Map(list.rows.map((row) => [row.id, row.isPlatform]));
    expect(byId.get(own)).toBe(false);
    expect(byId.get(PLATFORM_ANTHROPIC)).toBe(true);
    expect(byId.get(PLATFORM_OPENAI_COMPAT)).toBe(true);
  });

  test("a tenant can neither change nor delete one", async () => {
    for (const [handler, payload] of [
      [
        UPDATE,
        {
          id: PLATFORM_ANTHROPIC,
          version: 1,
          changes: { name: "mine", endpoint: "http://localhost:1/v1" },
        },
      ],
      [UPDATE, { id: PLATFORM_ANTHROPIC, version: 1, changes: { apiKey: TENANT_KEY } }],
      [DELETE, { id: PLATFORM_ANTHROPIC }],
    ] as const) {
      const err = await stack.http.writeErr(handler, payload, adminOf(2));
      // "platform:..." is no uuid, so the CRUD schema refuses it before any handler runs.
      expect(err.httpStatus).toBe(400);
    }
    // Nothing of that reached the platform key.
    await stack.http.writeOk(
      CHAT_WITH,
      { providerId: PLATFORM_ANTHROPIC, model: "metered-test" },
      userOf(2),
    );
    expect(providerState.lastApiKey).toBe(PLATFORM_KEY);
  });

  test("a tenant cannot write the platform key or address through the config API", async () => {
    for (const key of [
      PLATFORM_ANTHROPIC_KEY_QN,
      "ai-foundation:config:platform-anthropic-endpoint",
    ]) {
      const res = await stack.http.write(
        ConfigHandlers.set,
        { key, value: "http://localhost:1/v1", scope: "tenant" },
        adminOf(3),
      );
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    await stack.http.writeOk(
      CHAT_WITH,
      { providerId: PLATFORM_ANTHROPIC, model: "metered-test" },
      userOf(3),
    );
    expect(providerState.lastEndpoint).toBeUndefined();
  });

  test("one exists for tenants only while its key is set", async () => {
    const before = await stack.http.queryOk<{ rows: { value: string }[] }>(
      "ai-foundation:query:connection-options",
      { capability: "text" },
      adminOf(4),
    );
    expect(before.rows.map((row) => row.value)).toContain(PLATFORM_ANTHROPIC);
    expect(before.rows.map((row) => row.value)).not.toContain("platform:openrouter");
  });
});

describe("platform connections: refresh and address", () => {
  const REFRESH = "ai-foundation:write:refresh-models";
  const PLATFORM_ADDRESS = "http://localhost:11434/v1";

  test("a TenantAdmin cannot refresh a platform connection, a SystemAdmin can", async () => {
    const denied = await stack.http.writeErr(
      REFRESH,
      { connectionId: PLATFORM_ANTHROPIC },
      adminOf(20),
    );
    expect(denied.httpStatus).toBe(403);
    const refreshed = await stack.http.writeOk<{ connectionId: string }>(
      REFRESH,
      { connectionId: PLATFORM_ANTHROPIC },
      systemAdmin,
    );
    expect(refreshed.connectionId).toBe(PLATFORM_ANTHROPIC);
  });

  test("a TenantAdmin can still refresh its own connection", async () => {
    const own = await connectOwnKey(stack, adminOf(21));
    const refreshed = await stack.http.writeOk<{ connectionId: string }>(
      REFRESH,
      { connectionId: own },
      adminOf(21),
    );
    expect(refreshed.connectionId).toBe(own);
  });

  test("a platform address is listed for a SystemAdmin and hidden from a tenant role", async () => {
    await setSystem("ai-foundation:config:platform-openai-compat-endpoint", PLATFORM_ADDRESS);
    const endpointOf = async (user: SessionUser) => {
      const list = await stack.http.queryOk<{ rows: { id: string; endpoint: string | null }[] }>(
        "ai-foundation:query:list-connections",
        {},
        user,
      );
      return list.rows.find((row) => row.id === PLATFORM_OPENAI_COMPAT)?.endpoint;
    };
    expect(await endpointOf(systemAdmin)).toBe(PLATFORM_ADDRESS);
    expect(await endpointOf(adminOf(22))).toBeNull();
    expect(await endpointOf(userOf(22))).toBeNull();
    const catalog = await stack.http.queryOk(
      "ai-foundation:query:provider-catalog",
      {},
      adminOf(22),
    );
    expect(JSON.stringify(catalog)).not.toContain(PLATFORM_ADDRESS);
  });

  test("the connection options of a tenant role carry no platform address", async () => {
    await setSystem("ai-foundation:config:platform-openai-compat-endpoint", PLATFORM_ADDRESS);
    const options = await stack.http.queryOk<{
      rows: { value: string; description?: string }[];
    }>("ai-foundation:query:connection-options", { capability: "text" }, adminOf(23));
    const platform = options.rows.find((row) => row.value === PLATFORM_OPENAI_COMPAT);
    expect(platform?.description).toBe("OpenAI-compatible");
    expect(JSON.stringify(options)).not.toContain(PLATFORM_ADDRESS);
  });
});

describe("api key at rest", () => {
  beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
  afterAll(() => resetPiiSubjectKmsForTests());

  test("the column holds ciphertext and the persisted event never carries the plaintext", async () => {
    const plainKey = "sk-at-rest-plaintext-canary";
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "At rest", kind: "anthropic", apiKey: plainKey },
      adminOf(6),
    );
    const client = asRawClient(stack.db);

    const rows = (await client.unsafe(`SELECT api_key FROM ai_connections WHERE id = $1`, [
      created.id,
    ])) as ReadonlyArray<{ api_key: string | null }>;
    const stored = rows[0]?.api_key;
    expect(isPiiCiphertext(stored)).toBe(true);
    expect(stored).not.toContain(plainKey);

    const events = (await client.unsafe(
      `SELECT payload::text AS payload FROM kumiko_events WHERE aggregate_id = $1`,
      [created.id],
    )) as ReadonlyArray<{ payload: string }>;
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(event.payload).not.toContain(plainKey);
  });
});

describe("no key in any response", () => {
  const SECRET_VALUES = [PLATFORM_KEY, TENANT_KEY];

  test("lists, details, options, catalog and write echoes never carry a key", async () => {
    const admin = adminOf(5);
    const bodies: unknown[] = [];
    const created = await stack.http.writeOk<{ id: string; data: { apiKey: unknown } }>(
      CREATE,
      { name: "Keyed", kind: "anthropic", apiKey: TENANT_KEY },
      admin,
    );
    expect(created.data.apiKey).toBe(true);
    bodies.push(created);
    bodies.push(
      await stack.http.writeOk(
        UPDATE,
        await updatePayload(created.id, { name: "Keyed 2", apiKey: TENANT_KEY }, admin),
        admin,
      ),
    );
    bodies.push(await detailOf(created.id, admin));
    bodies.push(await stack.http.queryOk("ai-foundation:query:ai-connection:list", {}, admin));
    bodies.push(await stack.http.queryOk("ai-foundation:query:list-connections", {}, admin));
    bodies.push(
      await stack.http.queryOk("ai-foundation:query:get-connection", { id: created.id }, admin),
    );
    for (const capability of ["text", "image", "transcription", "speech"]) {
      bodies.push(
        await stack.http.queryOk("ai-foundation:query:connection-options", { capability }, admin),
      );
      bodies.push(
        await stack.http.queryOk(
          "ai-foundation:query:model-options",
          { capability, connectionId: created.id },
          admin,
        ),
      );
    }
    bodies.push(await stack.http.queryOk("ai-foundation:query:provider-catalog", {}, admin));
    bodies.push(
      await stack.http.writeOk(
        "ai-foundation:write:refresh-models",
        { connectionId: PLATFORM_ANTHROPIC },
        systemAdmin,
      ),
    );
    for (const body of bodies) {
      for (const secret of SECRET_VALUES) expect(JSON.stringify(body)).not.toContain(secret);
    }
  });

  test("apiKey semantics: omitted keeps, null deletes", async () => {
    const admin = adminOf(6);
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Keyed", kind: "anthropic", apiKey: TENANT_KEY },
      admin,
    );
    const kept = await stack.http.writeOk<{ data: { apiKey: unknown } }>(
      UPDATE,
      await updatePayload(created.id, { name: "Renamed", apiKey: "" }, admin),
      admin,
    );
    expect(kept.data.apiKey).toBe(true);
    const removed = await stack.http.writeOk<{ data: { apiKey: unknown } }>(
      UPDATE,
      await updatePayload(created.id, { apiKey: null }, admin),
      admin,
    );
    expect(removed.data.apiKey).toBeNull();
    await stack.http.writeOk(DELETE, { id: created.id }, admin);
    const gone = await stack.http.queryOk(
      "ai-foundation:query:get-connection",
      { id: created.id },
      admin,
    );
    expect(gone).toBeNull();
  });
});

describe("the key field", () => {
  type Row = {
    id: string;
    data: {
      version: number;
      status: string;
      modelCount: number | null;
    };
  };
  const createAs = (user: SessionUser, payload: Record<string, unknown>) =>
    stack.http.writeOk<Row>(CREATE, payload, user);
  const OPENAI = { name: "Local", kind: "openai-compatible", apiKey: TENANT_KEY } as const;

  test("the stored key is what the provider call carries", async () => {
    const own = await connectOwnKey(stack, adminOf(30));
    await stack.http.writeOk(CHAT_WITH, { providerId: own, model: "metered-test" }, userOf(30));
    expect(providerState.lastApiKey).toBe(TENANT_KEY);
  });

  test("a TenantAdmin cannot set status or modelCount", async () => {
    const admin = adminOf(31);
    const base = { name: "Sneaky", kind: "anthropic", apiKey: TENANT_KEY } as const;
    // The catalog facts are not part of the write schema at all.
    for (const extra of [{ status: "connected" }, { modelCount: 99 }]) {
      const err = await stack.http.writeErr(CREATE, { ...base, ...extra }, admin);
      expect(err.httpStatus).toBe(400);
    }
    const created = await createAs(admin, base);
    expect(created.data.status).toBe("unchecked");
    for (const changes of [{ status: "connected" }, { modelCount: 99 }]) {
      const err = await stack.http.writeErr(
        UPDATE,
        await updatePayload(created.id, changes, admin),
        admin,
      );
      expect(err.httpStatus).toBe(400);
    }
  });

  test("an address with a query, a fragment or no scheme is rejected", async () => {
    const admin = adminOf(32);
    for (const endpoint of [
      "http://localhost:11434/v1?x=1",
      "http://localhost:11434/v1#frag",
      "localhost:11434/v1",
    ]) {
      const err = await stack.http.writeErr(CREATE, { ...OPENAI, endpoint }, admin);
      expect(err.httpStatus).toBe(422);
    }
    expect(
      (await createAs(admin, { ...OPENAI, endpoint: "http://localhost:11434/v1" })).id,
    ).toBeString();
  });

  test("a changed address or kind needs the key again, with a new key it is accepted", async () => {
    const admin = adminOf(33);
    const created = await createAs(admin, { ...OPENAI, endpoint: "http://localhost:11434/v1" });
    for (const changes of [{ endpoint: "http://localhost:11435/v1" }, { kind: "anthropic" }]) {
      const err = await stack.http.writeErr(
        UPDATE,
        await updatePayload(created.id, changes, admin),
        admin,
      );
      expect(err.httpStatus).toBe(400);
    }
    // The failed attempts changed nothing and a plain rename needs no key.
    await stack.http.writeOk(
      UPDATE,
      await updatePayload(created.id, { name: "Renamed" }, admin),
      admin,
    );
    await stack.http.writeOk(
      UPDATE,
      await updatePayload(
        created.id,
        { endpoint: "http://localhost:11435/v1", apiKey: "sk-new-key" },
        admin,
      ),
      admin,
    );
    await stack.http.writeOk(
      CHAT_WITH,
      { providerId: created.id, model: "metered-test" },
      userOf(33),
    );
    expect(providerState.lastEndpoint).toBe("http://localhost:11435/v1");
    expect(providerState.lastApiKey).toBe("sk-new-key");
    await stack.http.writeOk(
      UPDATE,
      await updatePayload(created.id, { kind: "anthropic", apiKey: TENANT_KEY }, admin),
      admin,
    );
  });

  test.each(["openai", "anthropic"])(
    "switching an openai-compatible connection to %s stores no address",
    async (kind) => {
      const admin = adminOf(36);
      const created = await createAs(admin, { ...OPENAI, endpoint: "http://localhost:11434/v1" });
      await stack.http.writeOk(
        UPDATE,
        await updatePayload(created.id, { kind, apiKey: TENANT_KEY }, admin),
        admin,
      );
      const listed = await stack.http.queryOk<{
        rows: { id: string; kind: string; endpoint: string | null }[];
      }>("ai-foundation:query:list-connections", {}, admin);
      const row = listed.rows.find((r) => r.id === created.id);
      expect(row?.kind).toBe(kind);
      expect(row?.endpoint).toBeNull();
    },
  );

  test("a connection set as a standard model connection cannot be deleted until another is assigned", async () => {
    const admin = adminOf(35);
    const own = await connectOwnKey(stack, admin);
    const textConnectionKey = "ai-foundation:config:text-connection";
    await stack.http.writeOk(ConfigHandlers.set, { key: textConnectionKey, value: own }, admin);
    const refused = await stack.http.writeErr(DELETE, { id: own }, admin);
    expect(refused.httpStatus).toBe(422);
    expect(reasonOf(refused.details)).toBe(AiFoundationReasons.connectionIsStandard);
    expect(await detailOf(own, admin)).not.toBeNull();
    await stack.http.writeOk(ConfigHandlers.set, { key: textConnectionKey, value: "" }, admin);
    await stack.http.writeOk(DELETE, { id: own }, admin);
    expect(await detailOf(own, admin)).toBeNull();
  });

  test("a deleted connection resolves no key", async () => {
    const admin = adminOf(34);
    const own = await connectOwnKey(stack, admin);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "" },
      admin,
    );
    await stack.http.writeOk(DELETE, { id: own }, admin);
    const err = await stack.http.writeErr(
      CHAT_WITH,
      { providerId: own, model: "metered-test" },
      userOf(34),
    );
    expect(err.httpStatus).toBe(422);
    expect(providerState.chatCalls).toBe(0);
  });
});

describe("which connections serve which job", () => {
  test("anthropic never serves transcription or speech; it does serve text and images", async () => {
    const admin = adminOf(7);
    const own = await connectOwnKey(stack, admin);
    const options = async (capability: string) =>
      (
        await stack.http.queryOk<{ rows: { value: string }[] }>(
          "ai-foundation:query:connection-options",
          { capability },
          admin,
        )
      ).rows.map((row) => row.value);
    for (const capability of ["text", "image"]) {
      expect(await options(capability)).toEqual(expect.arrayContaining([own, PLATFORM_ANTHROPIC]));
    }
    for (const capability of ["transcription", "speech"]) {
      const served = await options(capability);
      expect(served).not.toContain(own);
      expect(served).not.toContain(PLATFORM_ANTHROPIC);
    }
  });
});

describe("the platform-model allow-list", () => {
  test("holds for the standard model on a platform connection", async () => {
    allowedOnPlatform = BLOCKED_MODEL_ONLY;
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION_QN, value: PLATFORM_ANTHROPIC, scope: "tenant" },
      adminOf(8),
    );
    const err = await stack.http.writeErr(CHAT, {}, userOf(8));
    expect(err.httpStatus).toBe(422);
    expect(providerState.chatCalls).toBe(0);
  });

  test("holds for a prompt naming the platform connection, and not for the tenant's own", async () => {
    allowedOnPlatform = BLOCKED_MODEL_ONLY;
    const err = await stack.http.writeErr(
      CHAT_WITH,
      { providerId: PLATFORM_ANTHROPIC, model: "metered-test" },
      userOf(9),
    );
    expect(err.httpStatus).toBe(422);
    const own = await connectOwnKey(stack, adminOf(9));
    await stack.http.writeOk(CHAT_WITH, { providerId: own, model: "metered-test" }, userOf(9));
    expect(providerState.lastApiKey).toBe(TENANT_KEY);
  });

  test("a standard connection still holding the pre-connection id 'anthropic' is an unknown connection", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION_QN, value: "anthropic", scope: "tenant" },
      adminOf(10),
    );
    const err = await stack.http.writeErr(CHAT, {}, userOf(10));
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.unknownProvider);
    expect(providerState.chatCalls).toBe(0);
  });
});
