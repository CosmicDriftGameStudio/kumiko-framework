// login-options on a host that resolves no tenant (apex): an anonymous POST /api/query runs under
// the system tenant because the query is tenantlessAnonymous, instead of failing with tenant_required.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures } from "./auth-mail-stack.ts";

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({ loginMethods: ["password", "code"] }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
    }),
    anonymousAccess: {},
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
      },
    },
    trustedProxyHops: 1,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("login-options without a tenant", () => {
  test("answers an anonymous caller on a host that resolves no tenant", async () => {
    const res = await stack.http.raw(
      "POST",
      "/api/query",
      { type: AuthQueries.loginOptions, payload: {} },
      { "X-Forwarded-For": "10.9.0.1" },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { loginMethods: string[]; passkey: boolean } };
    expect(body.data.loginMethods).toEqual(["password", "code"]);
    expect(body.data.passkey).toBe(false);
  });
});
