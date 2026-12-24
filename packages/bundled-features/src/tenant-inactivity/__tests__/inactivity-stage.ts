import { beforeAll, beforeEach } from "bun:test";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createManualClock,
  emptyStackBeforeEachTest,
  runJob,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature } from "../../channel-email/feature.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { configContext, makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import { createUserFeature, userTable } from "../../user/index.ts";
import { createTenantInactivityFeature } from "../feature.ts";
import type { TenantInactivityOptions } from "../options.ts";
import { tenantInactivityStateTable } from "../state-table.ts";

export const TENANT: TenantId = TestUsers.admin.tenantId;
export const KEEP_URL = "https://app.test/keep-account";
const OWNER_EMAIL = "owner@inactivity.test";

export const RULE = { after: { months: 12 }, warnings: [{ days: 30 }, { days: 7 }] } as const;
export const START = Temporal.Instant.from("2030-01-15T10:00:00Z");
export const daysBefore = (instant: Temporal.Instant, days: number) =>
  instant.subtract({ hours: days * 24 });
export const monthsAfter = (instant: Temporal.Instant, months: number) =>
  instant.toZonedDateTimeISO("UTC").add({ months }).toInstant();
export const DUE = monthsAfter(START, 12);
export const FIRST_WARNING_AT = daysBefore(DUE, 30);
export const SECOND_WARNING_AT = daysBefore(DUE, 7);

/** One app with tenant-inactivity, mails and sessions. Every test starts empty and at `START`. */
export function inactivitySuite(options: TenantInactivityOptions) {
  const clock = createManualClock(START);
  const transport = createInMemoryTransport();
  const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
  const sessionConfig = sessionCallbacksFromLateBound(callbacks).asAuthConfig();
  const stack = setupTestStackForSuite(() => ({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createComplianceProfilesFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport,
        resolveEmail: async (id) =>
          (await fetchOne<{ email: string }>(stack.db, userTable, { id }))?.email ?? null,
      }),
      createAuthFoundationFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature({ clock }),
      createTenantLifecycleFeature(),
      createTenantInactivityFeature(options),
    ],
    extraContext: (deps) => ({ ...createDeliveryTestContext(deps), ...configContext(), clock }),
    authConfig: {
      ...sessionConfig,
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    anonymousAccess: { defaultTenantId: TENANT },
    jobs: { consumerLane: "worker" },
  }));
  beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db, clock })));
  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    resetTenantLifecycleGateCacheForTests();
    await stack.redis.flushNamespace();
    await seedAuthMailTemplates(stack);
    transport.sent.length = 0;
    clock.set(START);
  });

  const { login } = makeSessionHelpers(stack, TENANT);
  const checkTenants = () => runJob(stack, "tenant-inactivity:job:check-inactive-tenants");

  return {
    stack,
    clock,
    sent: transport.sent,
    recipients: () => transport.sent.map((mail) => mail.to).sort(),
    checkTenants,
    async checkTenantsAt(instant: Temporal.Instant): Promise<void> {
      clock.set(instant);
      await checkTenants();
    },

    /** An active tenant with these members, by email; without any it has one owner. */
    async addTenant(
      id: TenantId = TENANT,
      members: Readonly<Record<string, string>> = { [OWNER_EMAIL]: "Admin" },
    ): Promise<void> {
      await seedTenant(stack.db, { id, key: `acme-${id.slice(-4)}`, name: "Acme Corp" });
      for (const [email, role] of Object.entries(members)) {
        await storedAccount(stack, { email, roles: [role], tenants: [id] });
      }
    },
    async statusOf(id: TenantId = TENANT): Promise<unknown> {
      return (await fetchOne<{ status: string }>(stack.db, tenantTable, { id }))?.status;
    },
    loginOwner: async () => (await login(OWNER_EMAIL, PASSWORD)).token,

    async keepAccount(token: string): Promise<Response> {
      // The anonymous handler is rate limited per IP; every call here shares the "unknown" bucket.
      await stack.redis.flushNamespace();
      const type = "tenant-inactivity:write:keep-account";
      return stack.http.raw("POST", "/api/write", { type, payload: { token } });
    },
    tokenInMail(mailIndex: number): string {
      // The mail renderer HTML-escapes "=" in the link as "&#x3D;".
      const match = /#token(?:=|&#x3D;)([^"<&\s]+)/.exec(transport.sent[mailIndex]?.html ?? "");
      if (!match?.[1]) throw new Error(`no keep-account token in mail ${mailIndex}`);
      return match[1];
    },

    /** The outlook as the platform operator sees it. */
    async outlook(tenantIdOverride: TenantId = TENANT): Promise<Record<string, unknown>> {
      // Pinned to the system tenant: a session in the tenant under test would count as its activity.
      const operator = { ...TestUsers.systemAdmin, tenantId: SYSTEM_TENANT_ID };
      const session = await withMintedSession(
        (user, meta) => callbacks.get().sessionCreator(user, meta),
        operator,
      );
      return stack.http.queryOk("tenant-inactivity:query:state", { tenantIdOverride }, session);
    },
    outlookWithToken(token: string, payload: { tenantIdOverride?: TenantId } = {}) {
      const query = { type: "tenant-inactivity:query:state", payload };
      return stack.http.raw("POST", "/api/query", query, { Authorization: `Bearer ${token}` });
    },
    storedStates: () =>
      selectMany<Record<string, unknown>>(stack.db, tenantInactivityStateTable, {}),
  };
}
