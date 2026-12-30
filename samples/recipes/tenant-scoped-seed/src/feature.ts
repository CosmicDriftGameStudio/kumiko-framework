import { registerTenantCreatedSeedHook } from "@cosmicdrift/kumiko-bundled-features/shared/tenant-created-seed-hook";
import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";

const incidentEntity = createEntity({
  name: "incident",
  table: "read_sample_seed_incidents",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
    severity: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});

export const incidentTable = buildEntityTable(incidentEntity);
const incidents = createEventStoreExecutor(incidentTable, incidentEntity, {
  entityName: "incident",
});

// #region tenant-seed
export const incidentsFeature = defineFeature("incidents", (r) => {
  r.requires({ features: ["tenant"] });
  r.entity(incidentEntity);

  registerTenantCreatedSeedHook(r, {
    reason: "seed starter incidents in the new tenant",
    // `tenantDb` and `systemUser` belong to the new tenant, not to whoever creates it.
    seed: async ({ tenantDb, systemUser }) => {
      for (const incident of [
        { title: "Welcome, your first incident", severity: "low" },
        { title: "Sample: high-severity example", severity: "high" },
      ]) {
        const created = await incidents.create(incident, systemUser, tenantDb);
        if (!created.isSuccess) {
          throw new InternalError({ message: `incident seed failed: ${created.error.code}` });
        }
      }
    },
  });
});
// #endregion tenant-seed
