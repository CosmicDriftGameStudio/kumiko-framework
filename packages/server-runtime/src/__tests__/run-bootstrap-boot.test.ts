// Boot-mode tests for runBootstrap — no real Postgres/Redis: the invite
// fail-fast runs before any boot step, and KUMIKO_DRY_RUN_ENV=boot exits
// before any connection. The provisioning itself is covered end to end by
// bundled-features' bootstrap.integration.test.ts.

import { describe, expect, test } from "bun:test";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { type RunBootstrapOptions, runBootstrap } from "../run-bootstrap.ts";
import { DRY_RUN_ENV, probeFeature, withClearedBootEnv } from "./boot-probe-fixture.ts";
import { captureConsoleForEachTest } from "./captured-io.ts";

// The invite flow mails through delivery, so the registry needs it.
const appFeatures = [
  createTemplateResolverFeature(),
  createRendererFoundationFeature(),
  createDeliveryFeature(),
  probeFeature,
];

const TENANT_ID = "00000000-0000-4000-8000-0000000000b1" as TenantId;

function bootstrapDryRun(options: Pick<RunBootstrapOptions, "auth" | "allowPlaintextPii">) {
  return runBootstrap({
    features: appFeatures,
    migrations: false,
    envSource: { ...DRY_RUN_ENV },
    tenants: [{ id: TENANT_ID, key: "acme", name: "Acme" }],
    systemAdmins: [{ email: "root@example.com", tenantId: TENANT_ID, role: "TenantAdmin" }],
    ...options,
  });
}

describe("runBootstrap boot-mode", () => {
  withClearedBootEnv();
  const output = captureConsoleForEachTest();

  test("KUMIKO_DRY_RUN_ENV=boot validates the composed registry and returns no report", async () => {
    const report = await bootstrapDryRun({
      allowPlaintextPii: "boot-mode test, nothing is stored",
      auth: { invite: { appUrl: "https://app.example.com/invite/accept" } },
    });
    expect(report).toBeUndefined();
    expect(output.lines.log.join("\n")).toContain("[runBootstrap] boot validation OK");
  });

  // Bootstrap has no other way to grant access than the invite flow.
  test.each<[string, RunBootstrapOptions["auth"]]>([
    ["auth without invite or mail", {}],
    ["auth.mail without SMTP_HOST", { mail: { baseUrl: "https://app.example.com" } }],
  ])("%s mounts no invite flow and fails fast", async (_name, auth) => {
    await expect(bootstrapDryRun({ auth })).rejects.toThrow("no invite flow mounted");
  });
});
