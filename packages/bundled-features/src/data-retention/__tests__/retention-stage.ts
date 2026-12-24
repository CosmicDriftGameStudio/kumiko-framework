import { buildEntityTable, selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  type EntityDefinition,
  type FeatureDefinition,
  type RetentionDef,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  deleteRowViaEventStore,
  runJob,
  seedRowViaEventStore,
  setupTestStackForSuite,
  storedEvents,
  updateRowViaEventStore,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { createDataRetentionFeature } from "../feature.ts";
import {
  type RunRetentionCleanupArgs,
  type RunRetentionCleanupResult,
  runRetentionCleanup,
} from "../run-retention-cleanup.ts";

type Values = Readonly<Record<string, unknown>>;

export const now = getTemporal().Now.instant();
export const daysFromNow = (days: number) => now.add({ hours: days * 24 });

/** Ages in days on both sides of the 30 days every fixture entity is kept for. */
export const EXPIRED = 60;
export const FRESH = 10;

export const ANONYMIZED = "[ANONYMIZED]";
export const anonymized = <F extends object>(field: F) => ({
  ...field,
  anonymize: () => ANONYMIZED,
});

export const businessText = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });

/** An entity with the given fields that keeps its rows for 30 days. */
export function keptFor30Days<const F>(
  name: string,
  strategy: RetentionDef["strategy"],
  fields: F,
  {
    reference,
    ...options
  }: Pick<EntityDefinition, "softDelete" | "lockedWhen" | "tenancy" | "systemStream"> &
    Pick<RetentionDef, "reference"> = {},
) {
  return createEntity({
    name,
    table: `read_${name.replaceAll("-", "_")}`,
    fields,
    retention: { keepFor: "30d", strategy, ...(reference && { reference }) },
    ...options,
  });
}

/** Why the sweep skipped rows of the entity. */
export const skipsOf = ({ skipped }: RunRetentionCleanupResult, { name }: EntityDefinition) =>
  skipped.filter(({ entityName }) => entityName === name).map(({ reason }) => reason);

type SuiteOptions = Omit<TestStackOptions, "features" | "jobs"> & {
  readonly features?: readonly FeatureDefinition[];
};

export function retentionSuite({ features = [], ...options }: SuiteOptions = {}) {
  let jobTenants: TenantId[] = [];
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [createDataRetentionFeature(), ...features],
    jobs: {
      consumerLane: "worker",
      scheduleCronJobs: false,
      getActiveTenantIds: async () => jobTenants,
    },
  }));

  return {
    stack,

    /** Rows and sweeps of one tenant, by default a new one. */
    as(user: SessionUser = userOfNewTenant()) {
      const { tenantId } = user;
      const scope = { tenantId };
      const targetOf = (entity: EntityDefinition) => ({
        table: buildEntityTable(entity),
        entity,
        entityName: entity.name,
      });
      const rows = (entity: EntityDefinition, where: WhereObject = {}) =>
        selectMany<Record<string, unknown>>(stack.db, buildEntityTable(entity), {
          ...where,
          tenantId,
        });
      return {
        user,
        rows,

        /** Back-dates the create event, which gives the row the date its retention starts. */
        async seed(entity: EntityDefinition, values: Values, ageDays = EXPIRED) {
          const id = generateId();
          const row = { id, ...values, ...(entity.tenancy !== "global" && scope) };
          await writtenAt(daysFromNow(-ageDays), () =>
            seedRowViaEventStore(stack.db, buildEntityTable(entity), row),
          );
          return id;
        },
        update: (entity: EntityDefinition, id: string, changes: Values) =>
          updateRowViaEventStore(stack.db, targetOf(entity), { id }, changes, scope),
        remove: (entity: EntityDefinition, id: string) =>
          deleteRowViaEventStore(stack.db, targetOf(entity), { id }, scope),

        labels: async (entity: EntityDefinition, where?: WhereObject) =>
          (await rows(entity, where)).map((row) => row["label"]).sort(),
        eventCount: async ({ name }: EntityDefinition) =>
          (await storedEvents(stack.db, { aggregateType: name, tenantId })).length,

        cleanup: (overrides: Partial<RunRetentionCleanupArgs> = {}) =>
          runRetentionCleanup({
            db: stack.db,
            registry: stack.registry,
            tenantId,
            preloadedTenantPreset: null,
            now,
            ...overrides,
          }),
        async runCleanupJob(job = "data-retention:job:retention-cleanup") {
          jobTenants = [tenantId];
          await runJob(stack, job);
        },
      };
    },
  };
}
