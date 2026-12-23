import { afterEach, beforeEach, expect } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers, TenantQueries } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import {
  TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_STARTED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN,
  type TenantDestructionStageName,
} from "../constants.ts";
import { TenantLifecycleHandlers } from "../index.ts";
import { resetTenantLifecycleGateCacheForTests } from "../lifecycle-gate.ts";
import { runTenantDestructionSweep } from "../run-tenant-destroy.ts";
import { driveDestructionToCompletion, seedDestroyingTenant } from "../testing.ts";

export const SET_PROFILE = "compliance-profiles:write:set-profile";
export const SWEEP_JOB = "tenant-lifecycle:job:run-tenant-destruction";
export const tenantAdmin = TestUsers.admin;
export const acmeId = tenantAdmin.tenantId;

type Row = Record<string, unknown>;
type StoredEventRow = { readonly type: string; readonly payload: Row };

export const instantNow = () => getTemporal().Now.instant();
/** Past every grace period and every keepFor. */
export const farFuture = () => instantNow().add({ hours: 24 * 3650 });

/** One app per call, emptied before each test. Call it at the top level of a test file. */
export function destructionSuite({ features = [], ...options }: Partial<TestStackOptions> = {}) {
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      ...features,
    ],
  }));
  let kms: InMemoryKmsAdapter;

  beforeEach(async () => {
    stack.events.reset();
    // The reset bypasses the handlers that invalidate the gate cache.
    resetTenantLifecycleGateCacheForTests();
    const projections = [...stack.registry.getAllProjections().values()];
    await resetTestTables(stack.db, [...projections.map(({ table }) => table), eventsTable]);
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });
  afterEach(() => resetPiiSubjectKmsForTests());

  const rowsOf = (table: Parameters<typeof selectMany>[1], where: WhereObject) =>
    selectMany<Row>(stack.db, table, where);
  const tenantRow = async (id: TenantId = acmeId) => (await rowsOf(tenantTable, { id }))[0];
  const eventsOf = (aggregateId: string) =>
    selectMany<StoredEventRow>(stack.db, eventsTable, { aggregateId });

  async function createTenant(key: string, name = `Tenant ${key}`): Promise<TenantId> {
    const payload = { key, name };
    const admin = TestUsers.systemAdmin;
    return (await stack.http.writeOk<{ id: TenantId }>(TenantHandlers.create, payload, admin)).id;
  }

  return {
    stack,
    rowsOf,
    tenantRow,
    eventsOf,
    createTenant,
    statusOf: async (id?: TenantId) => (await tenantRow(id))?.["status"],
    eventTypesOf: async (id: string) => (await eventsOf(id)).map((event) => event.type),
    streamVersion: async (id: TenantId) =>
      (await loadAggregate(stack.db, id, SYSTEM_TENANT_ID)).at(-1)?.version ?? 0,

    /** The tenant of `tenantAdmin` (or the given one) with a compliance profile. */
    async seedAcme(id: TenantId = acmeId, key = "acme"): Promise<void> {
      const tenant = { id, key, name: "ACME Corp" };
      await stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
      const admin = { ...tenantAdmin, tenantId: id };
      await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
    },
    async seedRow(
      table: Parameters<typeof seedRowViaEventStore>[1],
      tenantId: TenantId,
      values: Row,
    ): Promise<string> {
      const id = crypto.randomUUID();
      await seedRowViaEventStore(stack.db, table, { id, tenantId, ...values });
      return id;
    },

    requestDestruction: (user: SessionUser = tenantAdmin) =>
      stack.http.writeOk<{ status: string; gracePeriodEnd: string }>(
        TenantLifecycleHandlers.requestDestruction,
        {},
        user,
      ),
    cancelDestruction: (user: SessionUser = tenantAdmin) =>
      stack.http.writeOk<{ status: string }>(TenantLifecycleHandlers.cancelDestruction, {}, user),
    queryMe: () => stack.http.query(TenantQueries.me, {}, tenantAdmin),

    sweep: (now?: Temporal.Instant) =>
      runTenantDestructionSweep({ db: stack.db, registry: stack.registry, now }),
    sweepUntilSettled: (id: TenantId = acmeId) => driveDestructionToCompletion(stack, stack.db, id),
    /** Starts the destruction directly and sweeps, ten years ahead, until it is through. */
    async destroy(id: TenantId, searchAdapter?: typeof stack.search): Promise<void> {
      await seedDestroyingTenant(stack, id);
      const status = await driveDestructionToCompletion(stack, stack.db, id, searchAdapter);
      expect(status).toBe("destroyed");
    },
    async runJob(job: string): Promise<void> {
      await stack.jobRunner?.dispatch(job, {});
      await stack.drainJobs();
    },

    /** Payloads of one stage's events, by outcome. */
    async stageEvents(stage: TenantDestructionStageName, id: TenantId = acmeId) {
      const ofStage = (await eventsOf(id)).filter((event) => event.payload["stage"] === stage);
      const payloads = (type: string) =>
        ofStage.filter((event) => event.type === type).map((event) => event.payload);
      return {
        started: payloads(TENANT_DESTRUCTION_STAGE_STARTED_EVENT_QN),
        progressed: payloads(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_QN),
        failed: payloads(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN),
        abandoned: payloads(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN),
        succeeded: payloads(TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN),
      };
    },

    createKey: (subject: SubjectId) => kms.createKey(subject),
    async keyState(subject: SubjectId): Promise<"usable" | "erased"> {
      try {
        await kms.getKey(subject);
        return "usable";
      } catch (error) {
        if (error instanceof KeyErasedError) return "erased";
        throw error;
      }
    },
  };
}
