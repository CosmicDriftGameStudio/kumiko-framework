// Switching the signup off and on at runtime. `apply` flips the state in memory; that a handler
// call does the same is up to the tests of feature-toggles.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createFeatureTogglesFeature,
  GlobalFeatureToggleRuntime,
} from "@cosmicdrift/kumiko-bundled-features/feature-toggles";
import { type FeatureDefinition, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import {
  AUTH_SELF_REGISTRATION_FEATURE,
  createAuthSelfRegistrationToggleFeature,
} from "../self-registration-toggle.ts";
import { authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

function stageWithToggles(...companion: FeatureDefinition[]) {
  let effective: () => ReadonlySet<string> = () => new Set();
  const runtime = createLateBoundHolder<GlobalFeatureToggleRuntime>("runtime");
  const stage = authStackForSuite({
    mails: true,
    features: [...companion, createFeatureTogglesFeature({ getRuntime: () => runtime.get() })],
    auth: { signup: SIGNUP },
    effectiveFeatures: () => effective(),
    systemHooks: [],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
  beforeAll(async () => {
    runtime.set(new GlobalFeatureToggleRuntime(stage.stack.db, stage.stack.registry));
    await runtime.get().initialize();
    effective = runtime.get().effectiveFeatures;
  });
  // Drops what a test has applied, since nothing is stored.
  beforeEach(() => runtime.get().refresh());

  const requestSignup = async () =>
    expect((await stage.post("signup-request", { email: unusedEmail() })).status).toBe(200);
  const allowSignup = (allowed: boolean) =>
    runtime.get().apply(AUTH_SELF_REGISTRATION_FEATURE, allowed);
  return { ...stage, requestSignup, allowSignup };
}

describe("the switch for signups", () => {
  const { sentMails, requestSignup, allowSignup, signupStatus } = stageWithToggles(
    createAuthSelfRegistrationToggleFeature(),
  );

  test("is on by default", async () => {
    await requestSignup();
    expect(sentMails).toHaveLength(1);
  });

  // While off the answer is still 200, so it gives no hint about accounts.
  test("silently sends no mail while off, and sends again once it is back on", async () => {
    allowSignup(false);
    await requestSignup();
    expect(sentMails).toEqual([]);

    allowSignup(true);
    await requestSignup();
    expect(sentMails).toHaveLength(1);
  });

  test("shows in the status", async () => {
    expect(await signupStatus()).toMatchObject({ enabled: true });
    allowSignup(false);
    expect(await signupStatus()).toMatchObject({ enabled: false });
  });
});

// ctx.hasFeature() says no for a name that was never registered, which must not end the signup of
// an app that has feature-toggles without this switch.
describe("an app without the switch", () => {
  const { sentMails, requestSignup, signupStatus } = stageWithToggles();

  test("has its signup open", async () => {
    await requestSignup();
    expect(sentMails).toHaveLength(1);
    expect(await signupStatus()).toMatchObject({ enabled: true });
  });
});
