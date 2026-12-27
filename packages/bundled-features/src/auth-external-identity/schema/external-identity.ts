import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

// Lives on the system tenant like the user it belongs to: the sign-in happens before a tenant is chosen.
export const externalIdentityEntity = createEntity({
  name: "external-identity",
  description:
    "One Apple or Google account a user can sign in with: the provider and the provider's stable subject id. For Apple also the refresh token that revokes the sign-in. No e-mail address or profile data of the provider account is stored.",
  table: "read_external_identities",
  systemStream: true,
  tenancy: "global",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    provider: createTextField({
      required: true,
      maxLength: 20,
      personal: false,
      reason: "technical_reference",
    }),
    subject: createTextField({
      required: true,
      maxLength: 255,
      personal: { of: "userId" },
      find: "exact",
    }),
    appleRefreshToken: createTextField({ personal: { of: "userId" }, find: "secret" }),
    appleClientId: createTextField({ personal: false, reason: "technical_reference" }),
    // Set once, never cleared: such a sign-in may have come from a stolen session.
    linkedWithoutFreshSignIn: createBooleanField(),
  },
  indexes: [
    {
      unique: true,
      columns: ["provider", "subject"],
      name: "read_external_identities_subject_unique",
    },
    { columns: ["userId"], name: "read_external_identities_user_idx" },
  ],
});

export const externalIdentityTable = buildEntityTable(externalIdentityEntity);
