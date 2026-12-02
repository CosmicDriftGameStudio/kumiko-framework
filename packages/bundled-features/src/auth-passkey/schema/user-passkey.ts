import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createNumberField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseStringArrayJson } from "@cosmicdrift/kumiko-framework/utils";

// One row per registered passkey. Lives on the system tenant like the user it belongs to: the
// login happens before a tenant is chosen, so the tenant choice stays with the membership gate.
export const userPasskeyEntity = createEntity({
  name: "user-passkey",
  description:
    "One passkey a user registered for sign-in: the credential id and public key, the signature counter, the authenticator's transports, a user-chosen device name and when it was last used.",
  table: "read_user_passkey",
  systemStream: true,
  tenancy: "global",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    // Unique across tenants: passkey login looks the credential up before any tenant is known.
    credentialId: createTextField({
      sensitive: true,
      required: true,
      maxLength: 1400,
      personal: false,
      reason: "is_system_identifier",
    }),
    publicKey: createTextField({
      sensitive: true,
      required: true,
      maxLength: 2000,
      personal: false,
      reason: "technical_reference",
    }),
    signCount: createNumberField({ required: true }),
    // JSON-stringified string[] of authenticator transports.
    transports: createTextField({
      sensitive: true,
      required: true,
      maxLength: 200,
      personal: false,
      reason: "technical_reference",
    }),
    name: createTextField({
      required: true,
      maxLength: 100,
      personal: { of: "userId" },
      find: "none",
    }),
    backedUp: createBooleanField({ required: true }),
    lastUsedAt: createTimestampField(),
  },
  indexes: [
    { unique: true, columns: ["credentialId"], name: "read_user_passkey_credential_unique" },
    { columns: ["userId"], name: "read_user_passkey_user_idx" },
  ],
});

export const userPasskeyTable = buildEntityTable(userPasskeyEntity);

export function encodeTransports(transports: readonly string[]): string {
  return JSON.stringify(transports);
}

export function decodeTransports(stored: string): string[] {
  return [...parseStringArrayJson(stored)];
}
