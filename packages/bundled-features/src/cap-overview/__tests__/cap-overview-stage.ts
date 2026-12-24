// Shared stage of the cap overview tests: tenants on a tier, their own usage and the operator's
// list, read over HTTP on one real stack.

import { afterAll, beforeAll } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  colleagueOf,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTierEngineFeature, TierEngineHandlers } from "../../tier-engine/index.ts";
import { type CreateCapOverviewOptions, createCapOverviewFeature } from "../feature.ts";
import { CapOverviewQueries, type CapsUsageResult } from "../web/constants.ts";

export type ListRow = {
  readonly tenantId: string;
  readonly key: string;
  readonly name: string;
  readonly tier: string;
  readonly [capField: string]: unknown;
};
type ListPage = {
  readonly rows: readonly ListRow[];
  readonly nextCursor: string | null;
  readonly total?: number;
};

/** Every tenant name is a subject of its own, so one read key is one decrypted name. */
class RecordingKms extends InMemoryKmsAdapter {
  readonly keyReads: string[] = [];

  override async getKey(subject: SubjectId) {
    this.keyReads.push(subject.kind === "record" ? subject.id : subject.kind);
    return super.getKey(subject);
  }
}

export const operatorIn = (user: SessionUser) => colleagueOf(user, ["TenantAdmin", "SystemAdmin"]);

export function capOverviewStage(
  overview: CreateCapOverviewOptions,
  {
    features = [],
    tierEngine = createTierEngineFeature(),
    ...options
  }: Partial<TestStackOptions> & {
    readonly tierEngine?: ReturnType<typeof createTierEngineFeature>;
  } = {},
) {
  const stack = setupTestStackForSuite(() => ({
    ...options,
    searchConfig: {
      tenantId: SYSTEM_TENANT_ID,
      searchableFields: ["name"],
      rankingFields: ["name"],
    },
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature(),
      tierEngine,
      createCapOverviewFeature({ listCaps: overview.caps.map((cap) => cap.id), ...overview }),
      ...features,
    ],
    extraContext: ({ registry }) => {
      const configResolver = createConfigResolver();
      const configAccessorFactory = createConfigAccessorFactory(registry, configResolver);
      return { configResolver, configAccessorFactory };
    },
  }));
  const kms = new RecordingKms();
  beforeAll(() => configurePiiSubjectKms(kms));
  afterAll(resetPiiSubjectKmsForTests);

  /** The TenantAdmin of a new, named tenant on this tier. */
  async function tenantOn(tier: string, name = "Tenant", key?: string): Promise<SessionUser> {
    const admin = userOfNewTenant();
    const id = admin.tenantId;
    await seedTenant(stack.db, { id, key: key ?? `tenant-${id}`, name });
    await stack.http.writeOk(TierEngineHandlers.create, { tier }, operatorIn(admin));
    return admin;
  }

  /** The caps:usage rows by cap id, of the user's own tenant unless another one is asked for. */
  async function usageOf(user: SessionUser, tenantId?: TenantId) {
    const payload = tenantId === undefined ? {} : { tenantId };
    const query = CapOverviewQueries.capsUsage;
    const { rows } = await stack.http.queryOk<CapsUsageResult>(query, payload, user);
    return Object.fromEntries(rows.map((row) => [row.id, row]));
  }

  const platformOperator: SessionUser = TestUsers.systemAdmin;
  const listed = (payload: Record<string, unknown> = {}, operator = platformOperator) =>
    stack.http.queryOk<ListPage>(CapOverviewQueries.tenantCapsList, payload, operator);

  /** The list row of one tenant; the list is platform-wide. */
  async function listRowOf({ tenantId }: SessionUser, operator?: SessionUser) {
    const { rows } = await listed({ limit: 50 }, operator);
    return rows.find((row) => row.tenantId === tenantId);
  }

  return { stack, kms, tenantOn, usageOf, listed, listRowOf };
}
