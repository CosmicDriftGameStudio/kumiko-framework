// A private address the operator allowed in KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS can be saved on a
// connection and is reached by a real call through the app; anything else is refused with a 422
// that names the variable. The loopback opt-in stays off. Real HTTP and a real local server.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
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
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConnectionFetchForTenant } from "../connections/connection-fetch.ts";
import { createAiFoundationFeature } from "../feature.ts";
import { ALLOWED_PRIVATE_ENDPOINTS_ENV } from "../providers/private-endpoints.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { withAllowedPrivateEndpoints, withLoopbackOptIn } from "../testing.ts";
import { adminOf, CREATE, TEXT_CONNECTION_QN } from "./wiring-test-stack.ts";

const FETCH = "test-allowed-endpoint:write:fetch";
const KEY = "sk-lan-key";

const fetchProbeFeature = defineFeature("test-allowed-endpoint", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "fetch",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const bound = await createConnectionFetchForTenant(ctx, ctx.user.tenantId, "text");
      const response = await bound.fetch("/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      return { isSuccess: true as const, data: { status: response.status } };
    },
    access: { roles: ["TenantAdmin"] },
  });
});

let stack: TestStack;
let server: ReturnType<typeof Bun.serve>;
let seenAuthorization: (string | null)[] = [];
let restoreLoopbackOptIn: () => void;
let restoreAllowed: () => void;

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;
const endpointOn = (port: number) => `http://127.0.0.1:${port}/v1`;
const createOn = (tenantN: number, endpoint: string) =>
  stack.http.writeErr(
    CREATE,
    { name: "LAN", kind: "openai-compatible", endpoint, apiKey: KEY },
    adminOf(tenantN),
  );

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seenAuthorization.push(request.headers.get("authorization"));
      return Response.json({ ok: true });
    },
  });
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
      createAiFoundationFeature(),
      fetchProbeFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
});

afterAll(async () => {
  await server.stop(true);
  await stack.cleanup();
});

beforeEach(() => {
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
  restoreAllowed = withAllowedPrivateEndpoints(undefined);
  seenAuthorization = [];
});

afterEach(() => {
  restoreAllowed();
  restoreLoopbackOptIn();
});

describe("private endpoint without the operator allowance", () => {
  test("is refused with 422 and the message names the variable", async () => {
    const err = await createOn(1, endpointOn(server.port ?? 0));
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
    expect(JSON.stringify(err)).toContain(ALLOWED_PRIVATE_ENDPOINTS_ENV);
  });
});

describe("private endpoint the operator allowed", () => {
  test("can be saved and a call through the app reaches the server with the key", async () => {
    const port = server.port ?? 0;
    withAllowedPrivateEndpoints(`http://127.0.0.1:${port}`);
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "LAN", kind: "openai-compatible", endpoint: endpointOn(port), apiKey: KEY },
      adminOf(2),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION_QN, value: created.id },
      adminOf(2),
    );

    const result = await stack.http.writeOk<{ status: number }>(FETCH, {}, adminOf(2));

    expect(result.status).toBe(200);
    expect(seenAuthorization).toEqual([`Bearer ${KEY}`]);
  });

  test("another port is still refused", async () => {
    const port = server.port ?? 0;
    withAllowedPrivateEndpoints(`http://127.0.0.1:${port}`);
    const err = await createOn(3, endpointOn(port + 1));
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
  });
});
