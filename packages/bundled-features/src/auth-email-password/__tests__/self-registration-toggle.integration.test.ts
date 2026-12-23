// Runtime on/off switch for self-signup. runtime.apply() flips the in-memory snapshot directly;
// the set-handler/HTTP wiring is covered by feature-toggles' own tests.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createFeatureTogglesFeature,
  GlobalFeatureToggleRuntime,
  globalFeatureStateTable,
} from "@cosmicdrift/kumiko-bundled-features/feature-toggles";
import { type FeatureDefinition, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createLateBoundHolder, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import {
  AUTH_SELF_REGISTRATION_FEATURE,
  createAuthSelfRegistrationToggleFeature,
} from "../self-registration-toggle.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const APP_ACTIVATION_URL = "https://app.example.com/signup/complete";

type SignupStack = {
  readonly stack: TestStack;
  readonly runtime: GlobalFeatureToggleRuntime;
  readonly transport: ReturnType<typeof createInMemoryTransport>;
};

async function bootSignupStack(...companion: FeatureDefinition[]): Promise<SignupStack> {
  let effective: () => ReadonlySet<string> = () => new Set();
  const runtimeHolder = createLateBoundHolder<GlobalFeatureToggleRuntime>("runtime");
  const transport = createInMemoryTransport();
  const stack = await setupTestStack({
    features: [
      ...identityFeatures(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
      createAuthEmailPasswordFeature({
        signup: { tokenTtlMinutes: 60, appUrl: APP_ACTIVATION_URL },
      }),
      ...companion,
      createFeatureTogglesFeature({ getRuntime: () => runtimeHolder.get() }),
    ],
    effectiveFeatures: () => effective(),
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    systemHooks: [],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
      },
    },
  });

  await seedAuthMailTemplates(stack);

  const runtime = new GlobalFeatureToggleRuntime(stack.db, stack.registry);
  await runtime.initialize();
  effective = runtime.effectiveFeatures;
  runtimeHolder.set(runtime);
  return { stack, runtime, transport };
}

const postSignupRequest = (target: SignupStack, email: string) =>
  target.stack.http.raw("POST", "/api/auth/signup-request", { email });

async function registrationStatus(target: SignupStack): Promise<unknown> {
  const res = await target.stack.http.raw("POST", "/api/query", {
    type: "auth-email-password:query:signup-registration-status",
    payload: {},
  });
  return res.json();
}

describe("auth-self-registration toggle", () => {
  let app: SignupStack;

  beforeAll(async () => {
    app = await bootSignupStack(createAuthSelfRegistrationToggleFeature());
  });

  afterAll(async () => {
    await app.stack.cleanup();
  });

  beforeEach(async () => {
    await resetTestTables(app.stack.db, [userTable, globalFeatureStateTable, eventsTable]);
    await app.runtime.refresh();
    app.transport.sent.length = 0;
    await app.stack.redis.flushNamespace();
  });

  test("default (no override) → signup-request works", async () => {
    const res = await postSignupRequest(app, "alice@example.com");
    expect(res.status).toBe(200);
    expect(app.transport.sent).toHaveLength(1);
  });

  // Still 200 while off: a silent success prevents account enumeration.
  test("runtime off → signup-request still 200 but no mail sent", async () => {
    app.runtime.apply(AUTH_SELF_REGISTRATION_FEATURE, false);

    const res = await postSignupRequest(app, "blocked@example.com");
    expect(res.status).toBe(200);
    expect(app.transport.sent).toHaveLength(0);
  });

  test("runtime back on → mail sends again", async () => {
    app.runtime.apply(AUTH_SELF_REGISTRATION_FEATURE, false);
    await postSignupRequest(app, "still-blocked@example.com");
    expect(app.transport.sent).toHaveLength(0);

    app.runtime.apply(AUTH_SELF_REGISTRATION_FEATURE, true);
    const res = await postSignupRequest(app, "reenabled@example.com");
    expect(res.status).toBe(200);
    expect(app.transport.sent).toHaveLength(1);
  });

  test("status query reflects the runtime flip", async () => {
    expect(await registrationStatus(app)).toMatchObject({ data: { enabled: true } });

    app.runtime.apply(AUTH_SELF_REGISTRATION_FEATURE, false);
    expect(await registrationStatus(app)).toMatchObject({ data: { enabled: false } });
  });
});

// An app that mounts feature-toggles but never composed the companion toggle feature must not go
// signup-dead: ctx.hasFeature() is fail-closed for a name the registry never registered.
describe("auth-self-registration toggle — companion feature NOT composed", () => {
  let bare: SignupStack;

  beforeAll(async () => {
    bare = await bootSignupStack();
  });

  afterAll(async () => {
    await bare.stack.cleanup();
  });

  test("signup-request still sends mail when the companion toggle feature was never composed", async () => {
    const res = await postSignupRequest(bare, "not-toggle-aware@example.com");
    expect(res.status).toBe(200);
    expect(bare.transport.sent).toHaveLength(1);
  });

  test("signup-registration-status reports enabled:true with no toggle feature mounted", async () => {
    expect(await registrationStatus(bare)).toMatchObject({ data: { enabled: true } });
  });
});
