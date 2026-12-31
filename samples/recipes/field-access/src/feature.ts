import {
  createEntity,
  createEntityExecutor,
  createNumberField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// #region entity
export const employeeEntity = createEntity({
  name: "employee",
  table: "read_sample_employees",
  fields: {
    name: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    email: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    // #region salary
    salary: createNumberField({
      access: { read: ["Admin", "Accounting"], write: ["Admin"] },
    }),
    // #endregion salary
    internalNotes: createTextField({
      personal: { of: "id" },
      find: "none",
      access: { read: ["Admin"], write: ["Admin"] },
    }),
  },
});
// #endregion entity

const allRoles = { access: { roles: ["Admin", "Accounting", "Employee"] } } as const;

export const employeeFeature = defineFeature("hr", (r) => {
  const { executor } = createEntityExecutor(employeeEntity);
  r.crud(employeeEntity, {
    write: allRoles,
    read: allRoles,
    verbs: { delete: false, list: false, restore: false },
  });

  r.writeHandler({
    name: "employee:set-salary",
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: z.object({ salary: z.number() }),
    }),
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => executor.update(event.payload, event.user, ctx.db),
  });
});
