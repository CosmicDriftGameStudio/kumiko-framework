import {
  createEntity,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  PUSH_DEVICE_NAME_MAX_LENGTH,
  PUSH_DEVICE_PERMISSIONS,
  PUSH_DEVICE_PLATFORMS,
  PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT,
  PUSH_DEVICE_TOKEN_MAX_LENGTH,
  PUSH_TEST_ANSWERS,
  PUSH_TEST_OUTCOMES,
} from "./constants.ts";

// One row per session: a user signed in on a phone and a tablet has two devices, and revoking a
// session removes exactly its device. userId and sessionId are stamped from the caller's session
// by register-device, never client-supplied.
export const pushDeviceEntity = createEntity({
  name: "push-device",
  table: "read_push_devices",
  fields: {
    userId: createTextField({ personal: "ref", required: true }),
    // A random session id: plain so revoke cleanup can find it by SQL equality across tenants.
    sessionId: createTextField({
      required: true,
      maxLength: 36,
      personal: false,
      reason: "pseudonymous_fk",
    }),
    platform: createSelectField({ options: PUSH_DEVICE_PLATFORMS, required: true }),
    // Encrypted under the user's key: forgetting the user shreds every token.
    // Empty while the user has notifications off on the device ("denied"): nothing to send to.
    token: createTextField({
      maxLength: PUSH_DEVICE_TOKEN_MAX_LENGTH,
      personal: { of: "userId" },
      find: "none",
    }),
    // SHA-256 of the token: finds the same physical device under another session or user without decrypting.
    tokenHash: createTextField({
      maxLength: 64,
      personal: false,
      reason: "token_digest",
    }),
    // Unset on rows from before the field: those count as granted.
    permission: createSelectField({ options: PUSH_DEVICE_PERMISSIONS }),
    // What the user named the device ("iPhone 17"); goes with the person's key like the token.
    deviceName: createTextField({
      maxLength: PUSH_DEVICE_NAME_MAX_LENGTH,
      personal: { of: "userId" },
      find: "none",
    }),
    // The last test alarm: when it went out, whether Apple or Google took it, and the person's answer.
    lastTestAt: createTimestampField({}),
    lastTestOutcome: createSelectField({ options: PUSH_TEST_OUTCOMES }),
    lastTestAnswer: createSelectField({ options: PUSH_TEST_ANSWERS }),
  },
  indexes: [
    { columns: ["tokenHash", "tenantId"] },
    {
      columns: ["tenantId", "sessionId"],
      unique: true,
      name: PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT,
    },
    { columns: ["userId", "tenantId"] },
  ],
});
