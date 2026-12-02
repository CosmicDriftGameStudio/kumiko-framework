import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

// Presence-only factor: the code is mailed on every sign-in, so no secret is
// stored. One row per (userId, tenantId) like user-mfa; a user has at most
// one of the two rows.
export const userMfaEmailEntity = createEntity({
  name: "user-mfa-email",
  description:
    "One user's e-mail code two-factor enrollment: a presence row with when the factor was enabled and last used; no secret is stored because the code is mailed on each sign-in.",
  table: "read_user_mfa_email",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    enabledAt: createTimestampField({ required: true }),
    lastUsedAt: createTimestampField(),
  },
  indexes: [
    { unique: true, columns: ["userId", "tenantId"], name: "read_user_mfa_email_user_unique" },
  ],
});

export const userMfaEmailTable = buildEntityTable(userMfaEmailEntity);
