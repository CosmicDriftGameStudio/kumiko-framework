import { describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  withBootValidatorFixture,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextLongText, plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";

type Env = Parameters<typeof withEnv>[0];

const secretWith = (
  apiKey: EntityDefinition["fields"][string],
  spec: Partial<EntityDefinition> = {},
) => [
  defineFeature("a", (r) => {
    r.entity(createEntity({ fields: { apiKey }, ...spec, name: "secret" }));
  }),
];

const encryptedText = { ...plaintextText, encrypted: true };
const secret = secretWith(encryptedText);
const uniqueApiKey: Partial<EntityDefinition> = {
  indexes: [{ columns: ["apiKey"], unique: true }],
};

const KEY_BYTES = "k".repeat(32);
const masterKey = (bytes: string): Env => ({
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.from(bytes).toString("base64"),
});
const NO_MASTER_KEY: Env = { KUMIKO_SECRETS_MASTER_KEY_V1: undefined };

test("an encrypted field boots when a master key is available", async () => {
  await withEnv(masterKey(KEY_BYTES), () => {
    expect(() => validateBoot(secret)).not.toThrow();
  });
});

test.each<[string, Env, ReturnType<typeof secretWith>, RegExp]>([
  ["a malformed master key (not 32 bytes)", masterKey("too-short"), secret, /master key/i],
  ["an encrypted text without a master key", NO_MASTER_KEY, secret, /master key/i],
  // Encrypted longText must not slip past the key check: encryption would fail silently.
  [
    "an encrypted longText without a master key",
    NO_MASTER_KEY,
    secretWith({ ...plaintextLongText, encrypted: true }),
    /master key/i,
  ],
  [
    "encrypted and searchable",
    {},
    secretWith({ ...encryptedText, searchable: true }),
    /apiKey.*cannot be both encrypted and searchable/i,
  ],
  [
    "encrypted and sortable",
    {},
    secretWith({ ...encryptedText, sortable: true }),
    /apiKey.*cannot be both encrypted and sortable/i,
  ],
  // AES-GCM ciphertext is non-deterministic: an equality filter would never match and a
  // unique index could never detect a duplicate plaintext.
  [
    "encrypted and filterable",
    {},
    secretWith({ ...encryptedText, filterable: true }),
    /apiKey.*encrypted and filterable/i,
  ],
  [
    "a unique index over an encrypted column",
    {},
    secretWith(encryptedText, uniqueApiKey),
    /apiKey.*encrypted.*unique index/i,
  ],
])("rejects %s", async (_name, env, app, message) => {
  await withEnv(env, () => {
    expect(() => validateBoot(app)).toThrow(message);
  });
});

describe("entityFieldCipher option", () => {
  const app = withBootValidatorFixture(secret);

  test("a runner-provided cipher satisfies encrypted fields without any env KEK", () => {
    const entityFieldCipher = createTestEnvelopeCipher(Buffer.alloc(32, 7).toString("base64"));
    expect(() => validateBootRaw(app, { env: {}, entityFieldCipher })).not.toThrow();
  });

  test("without the cipher and without an env KEK the error names both ways out", () => {
    expect(() => validateBootRaw(app, { env: {} })).toThrow(
      /KUMIKO_SECRETS_MASTER_KEY_V1.*masterKey/s,
    );
  });
});
