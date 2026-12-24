import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  consoleCallsFromNamespace,
  consoleCallsMentioning,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { warnOnUniqueAccessRoles } from "../access-roles.ts";
import type { BootWarning, BootWarningSink } from "../boot-warning.ts";
import { validateBoot } from "../index.ts";
import {
  SECURITY_BASELINE_FEATURE_NAMES,
  warnOnMissingSecurityBaseline,
} from "../security-baseline.ts";

function warningsOf(check: (warn: BootWarningSink) => void): BootWarning[] {
  const warnings: BootWarning[] = [];
  check((warning) => {
    warnings.push(warning);
  });
  return warnings;
}

const stubFeature = (name: string) => defineFeature(name, () => {});
const fullBaseline = SECURITY_BASELINE_FEATURE_NAMES.map(stubFeature);

describe("warnOnMissingSecurityBaseline", () => {
  const baselineWarnings = (features: FeatureDefinition[], nodeEnv: string | undefined) =>
    warningsOf((warn) => warnOnMissingSecurityBaseline(warn, features, nodeEnv));

  test("production without any baseline feature warns once and names all four", () => {
    const warnings = baselineWarnings([], "production");

    expect(warnings.map(({ kind }) => kind)).toEqual(["security/baseline-incomplete"]);
    const message = warnings[0]?.message;
    for (const name of SECURITY_BASELINE_FEATURE_NAMES) expect(message).toContain(name);
    expect(message).toContain("composeSecurityStack()");
    expect(message).not.toContain("securityBaselineFeatures");
  });

  test("production with sessions and audit warns about the other two only", () => {
    const features = [stubFeature("sessions"), stubFeature("audit")];
    const warnings = baselineWarnings(features, "production");

    expect(warnings.map(({ kind }) => kind)).toEqual(["security/baseline-incomplete"]);
    expect(warnings[0]?.message).toContain("missing feature(s): crypto-shredding, rate-limiting.");
  });

  test.each<[string, FeatureDefinition[], string | undefined]>([
    ["all four in production", fullBaseline, "production"],
    ["none in development", [], "development"],
    ["none in test", [], "test"],
    ["none without NODE_ENV", [], undefined],
  ])("stays silent with %s", (_name, features, nodeEnv) => {
    expect(baselineWarnings(features, nodeEnv)).toEqual([]);
  });
});

describe("warnOnUniqueAccessRoles", () => {
  const roles = (role: string) => ({ access: { roles: [role] } });
  const createUser = defineFeature("users", (r) => {
    r.writeHandler(stubWrite("create-user", roles("Admin")));
  });
  const listInvoices = defineFeature("billing", (r) => {
    r.queryHandler(stubQuery("list-invoices", roles("Admin")));
  });
  const builtInRoles = defineFeature("misc", (r) => {
    r.writeHandler(stubWrite("open-endpoint", roles("all")));
    const stream = { name: "audit-log", schema: z.object({}), handler: async function* () {} };
    r.streamHandler({ ...stream, ...roles("system") });
  });
  const roleWarnings = (...features: FeatureDefinition[]) =>
    warningsOf((warn) => warnOnUniqueAccessRoles(warn, features));

  test("warns when a role is used by exactly one handler", () => {
    const warnings = roleWarnings(createUser);

    expect(warnings.map(({ kind }) => kind)).toEqual(["access/unique-role"]);
    expect(warnings[0]?.message).toContain("Admin");
    expect(warnings[0]?.message).toContain("users:write:create-user");
  });

  test("stays silent for a shared role and for the built-in roles all and system", () => {
    expect(roleWarnings(createUser, listInvoices)).toEqual([]);
    expect(roleWarnings(builtInRoles)).toEqual([]);
  });
});

describe("validateBoot", () => {
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  test("a production boot with the full baseline logs nothing", async () => {
    await withEnv({ NODE_ENV: "production" }, () => validateBoot(fullBaseline));
    expect(consoleCallsFromNamespace(warnSpy, "kumiko:boot")).toHaveLength(0);
  });

  test("a production boot without the baseline warns once but does not throw", async () => {
    await withEnv({ NODE_ENV: "production" }, () => validateBoot([]));
    expect(consoleCallsMentioning(warnSpy, "security baseline is incomplete")).toHaveLength(1);
  });

  test("a toggleable(default=false) dependency is returned and still logged", () => {
    const optIn = defineFeature("b", (r) => {
      r.toggleable({ default: false });
    });
    const dependent = defineFeature("a", (r) => {
      r.requires({ features: ["b"] });
    });
    const { warnings } = validateBoot([dependent, optIn]);

    expect(warnings).toEqual([
      expect.objectContaining({ kind: "config/toggleable-dependency", feature: "a" }),
    ]);
    expect(warnings[0]?.message).toContain('requires "b"');
    expect(consoleCallsMentioning(warnSpy, warnings[0]?.message ?? "")).toHaveLength(1);
  });

  test("user-data-rights without a persistent file provider is an ephemeral-store warning", () => {
    const { warnings } = validateBoot([stubFeature("user-data-rights")]);
    expect(warnings).toContainEqual(expect.objectContaining({ kind: "gdpr/ephemeral-store" }));
  });

  test("a clean composition returns no warnings", () => {
    expect(validateBoot([stubFeature("solo")]).warnings).toEqual([]);
  });
});
