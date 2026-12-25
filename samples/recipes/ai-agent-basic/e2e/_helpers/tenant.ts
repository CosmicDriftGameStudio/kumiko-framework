// @runtime test

import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  apiWrite,
  type E2eSeededTenant,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import {
  SERVICE_DESK_ADMIN_EMAIL,
  SERVICE_DESK_TICKET_SUBJECTS,
  ticketNumberAt,
} from "../../src/app/constants.ts";
import { COMPANY_NAME, seedCompanyProfile } from "../../src/company-profile.ts";
import { seedTenantAgentPermissions } from "../../src/tenant-permissions.ts";

export const SERVICE_DESK_PRESENTED_EMAIL = SERVICE_DESK_ADMIN_EMAIL;

export type ScriptedResponse =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly streamHold?: { readonly afterChars: number; readonly ms: number };
      readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
      readonly respondedModel?: string;
      readonly stopReason?: "end_turn" | "max_tokens";
    }
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "tools";
      readonly calls: readonly {
        readonly name: string;
        readonly input: Readonly<Record<string, unknown>>;
      }[];
    }
  | { readonly kind: "reset" };

// Own tenant per scenario: the mock LLM queue, the tickets and the tenant config are all
// tenant-scoped, so parallel scenarios cannot see each other's state. The tenant rules are written
// by a separate seed admin: the assistant settings list the rules their own author wrote, and the
// shots must show only the ones the scenario adds. Leaves the context logged in as the shown admin.
export type ServiceDeskSeedOptions = {
  readonly inheritSystemTextConnection?: boolean;
  readonly adminDisplayName?: string;
};

export type ServiceDeskSeed = {
  readonly tenant: E2eSeededTenant;
  readonly shownAdmin: Parameters<E2eSeededTenant["loginAs"]>[1];
};

export async function seedServiceDeskTenant(
  page: Page,
  fixtures: Pick<ScenarioFixtures, "seedTenant" | "presentIdentities">,
  options: ServiceDeskSeedOptions = {},
): Promise<E2eSeededTenant> {
  return (await seedServiceDeskTenantWithAdmin(page, fixtures, options)).tenant;
}

// A tenant row outranks the system-wide text connection that the serial platform scenarios set while
// others run in parallel, so by default every tenant is pinned to the mock connection; a model it
// inherits from the system row falls back to the mock adapter's default. A scenario that needs the
// system row to resolve for the tenant passes `inheritSystemTextConnection`.
export async function seedServiceDeskTenantWithAdmin(
  page: Page,
  fixtures: Pick<ScenarioFixtures, "seedTenant" | "presentIdentities">,
  options: ServiceDeskSeedOptions = {},
): Promise<ServiceDeskSeed> {
  const tenant = await fixtures.seedTenant({ name: COMPANY_NAME });
  await seedTenantAgentPermissions((qn, payload) => apiWrite(page.request, qn, payload));
  await seedCompanyProfile((qn, payload) => apiWrite(page.request, qn, payload));
  const shownAdmin = await tenant.addUser([ROLES.TenantAdmin], {
    displayName: options.adminDisplayName ?? "Service Desk Admin",
  });
  await tenant.loginAs(page, shownAdmin);
  fixtures.presentIdentities([{ from: shownAdmin.email, to: SERVICE_DESK_PRESENTED_EMAIL }]);
  for (const [index, subject] of SERVICE_DESK_TICKET_SUBJECTS.entries()) {
    await apiWrite(page.request, "service-desk:write:ticket:create", {
      subject,
      number: ticketNumberAt(index),
      customerEmail: "customer@example.com",
      status: "open",
    });
  }
  if (options.inheritSystemTextConnection !== true) {
    await apiWrite(page.request, ConfigHandlers.set, {
      key: "ai-foundation:config:text-connection",
      value: "mock",
      scope: "tenant",
    });
  }
  return { tenant, shownAdmin };
}

export async function scriptAgent(
  tenant: E2eSeededTenant,
  responses: readonly ScriptedResponse[],
): Promise<void> {
  await tenant.seed("agent-script", { responses });
}
