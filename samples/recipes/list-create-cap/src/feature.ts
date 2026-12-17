import type { CapSpec } from "@cosmicdrift/kumiko-bundled-features/cap-overview";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";

export const TASK_LIMIT = 2;
// CapSpec.id: the list's `createCap` names it, and the caps:usage row carries it.
export const TASK_CAP_ID = "tasks";

export const taskEntity = createEntity({
  name: "task",
  table: "read_list_create_cap_tasks",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});
const taskTable = buildEntityTable(taskEntity);

// Caps of a tenant's tier would go through `limit(tier)`; one fixed quota keeps the recipe small.
export const taskCap: CapSpec = {
  id: TASK_CAP_ID,
  label: "list-create-cap.caps.tasks",
  limit: () => TASK_LIMIT,
  usage: async (db, tenantId) => (await selectMany(db, taskTable, { tenantId: [tenantId] })).length,
  // The greyed-out state follows a colleague's create or delete without a reload.
  liveIfMounted: [taskEntity.name],
};

export const taskListFeature = defineFeature("list-create-cap", (r) => {
  r.crud(taskEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin"] } },
  });

  r.screen({
    id: "task-list",
    type: "entityList",
    entity: "task",
    columns: ["title"],
    // Create is greyed out and says "Limit reached" once usage reaches the limit.
    createCap: TASK_CAP_ID,
  });
});
