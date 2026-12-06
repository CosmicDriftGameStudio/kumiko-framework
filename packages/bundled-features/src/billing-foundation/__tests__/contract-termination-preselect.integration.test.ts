// § 356a withdrawal button: the public termination page opens with the declaration type
// preselected through `?type=`. Real HTTP against the mounted page routes.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferenceEntity } from "../../delivery/tables.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { templateResourceEntity } from "../../template-resolver/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import {
  createContractTerminationRoutes,
  terminationPagePath,
} from "../consumer-protection/termination-pages.ts";
import { createBillingFoundationFeature } from "../feature.ts";

let stack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => "unused@test.local",
      }),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        consumerProtection: {
          termsTextBlock: "billing-terms",
          vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
          operatorEmail: "billing@example.com",
          legalLinks: {
            terms: "/legal/terms",
            withdrawal: "/legal/withdrawal",
            privacy: "https://example.com/privacy",
          },
        },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
    extraRoutes: createContractTerminationRoutes(),
    anonymousAccess: { defaultTenantId: "00000000-0000-4000-8000-000000008100" },
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("termination-preselect"),
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  await unsafeCreateEntityTable(stack.db, notificationPreferenceEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

function nextClientIp(): string {
  ipCounter += 1;
  return `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

function checkedRadio(html: string, name: string): string | undefined {
  return new RegExp(`<input type="radio" name="${name}" value="([^"]+)" checked>`).exec(html)?.[1];
}

describe("termination page preselection", () => {
  test.each([
    ["/legal/kuendigen?type=withdrawal", "withdrawal", "Vertrag widerrufen"],
    ["/legal/cancel?type=withdrawal", "withdrawal", "Withdraw from your contract"],
    ["/legal/kuendigen?type=termination", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/kuendigen?type=bogus", "termination", "Vertrag kündigen oder widerrufen"],
    ["/legal/cancel", "termination", "Terminate or withdraw from your contract"],
  ])("GET %s preselects %s and shows %s", async (path, checked, title) => {
    const res = await stack.app.request(path, {}, nextClientIp());
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(checkedRadio(html, "declarationType")).toBe(checked);
    expect(html).toContain(`<h1>${title}</h1>`);
  });

  test("terminationPagePath builds the preselecting link and falls back to the default path", () => {
    expect(terminationPagePath("de", { declarationType: "withdrawal" })).toBe(
      "/legal/kuendigen?type=withdrawal",
    );
    expect(terminationPagePath("en", { paths: { en: "/x/cancel" } })).toBe("/x/cancel");
  });

  test("a rejected withdrawal declaration keeps the withdrawal heading", async () => {
    const res = await stack.app.request(
      "/legal/kuendigen",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          declarationType: "withdrawal",
          terminationKind: "ordinary",
          name: "",
          email: "page@example.com",
          step: "review",
        }).toString(),
      },
      nextClientIp(),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("<h1>Vertrag widerrufen</h1>");
  });
});
