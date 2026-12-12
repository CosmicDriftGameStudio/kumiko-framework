import { deriveEntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { LIFECYCLE_MAIL_STATE_ENTITY, LIFECYCLE_MAIL_STEP_STATUSES } from "./constants.ts";

// One row per tenant, owner and step. Direct-write store: the daily job inserts rows, there is no
// aggregate or event stream behind it.
export const lifecycleMailStepEntity = createEntity({
  name: LIFECYCLE_MAIL_STATE_ENTITY,
  table: "store_lifecycle_mail_step",
  softDelete: false,
  fields: {
    tenantId: createTextField({
      required: true,
      maxLength: 36,
      access: { write: access.privileged },
      personal: false,
      reason: "pseudonymous_fk",
    }),
    userId: createTextField({
      required: true,
      maxLength: 36,
      access: { write: access.privileged },
      personal: false,
      reason: "pseudonymous_fk",
    }),
    stepId: createTextField({
      required: true,
      maxLength: 100,
      access: { write: access.privileged },
      personal: false,
      reason: "technical_reference",
    }),
    status: createSelectField({
      required: true,
      options: LIFECYCLE_MAIL_STEP_STATUSES,
      access: { write: access.privileged },
    }),
    at: createTimestampField({ required: true, access: { write: access.privileged } }),
  },
  indexes: [
    {
      unique: true,
      columns: ["tenantId", "userId", "stepId"],
      name: "store_lifecycle_mail_step_unique",
    },
  ],
});

export const lifecycleMailStepTable = deriveEntityTableMeta(lifecycleMailStepEntity, {
  source: "unmanaged",
});
