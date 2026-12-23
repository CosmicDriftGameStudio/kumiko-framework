import { describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  withBootValidatorFixture,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";

type EntitySpec = Parameters<typeof createEntity>[0];
type Env = Parameters<typeof withEnv>[0];

const encrypted = <const TExtra extends object>(
  extra: TExtra,
  type: "text" | "longText" = "text",
) =>
  ({
    type,
    allowPlaintext: "test fixture value, not personal data",
    encrypted: true,
    ...extra,
  }) as const;

function features(fields: EntitySpec["fields"], spec: Partial<EntitySpec> = {}) {
  return [
    defineFeature("a", (r) => {
      r.entity(createEntity({ name: "secret", table: "Secrets", fields, ...spec }));
    }),
  ];
}

const MASTER_KEY = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
const NO_MASTER_KEY: Env = { KUMIKO_SECRETS_MASTER_KEY_V1: undefined };

test.each([
  [
    "searchable",
    features({ apiKey: encrypted({ searchable: true }) }),
    /apiKey.*cannot be both encrypted and searchable/i,
  ],
  [
    "sortable",
    features({ token: encrypted({ sortable: true }) }),
    /token.*cannot be both encrypted and sortable/i,
  ],
])("rejects encrypted + %s field", (_name, app, message) => {
  expect(() => validateBoot(app)).toThrow(message);
});

test("allows encrypted field when a master key keyring is available", async () => {
  await withEnv({ KUMIKO_SECRETS_MASTER_KEY_V1: MASTER_KEY }, () => {
    expect(() => validateBoot(features({ apiKey: encrypted({}) }))).not.toThrow();
  });
});

test.each<[string, Env, ReturnType<typeof features>, RegExp]>([
  [
    "the master key is malformed (not 32 bytes)",
    { KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.from("too-short").toString("base64") },
    features({ apiKey: encrypted({}) }),
    /master key/i,
  ],
  [
    "a text field is encrypted but no master key is available",
    NO_MASTER_KEY,
    features({ apiKey: encrypted({}) }),
    /master key/i,
  ],
  // Encrypted longText must not slip past the key check: encryption would fail silently.
  [
    "a longText field is encrypted but no master key is available",
    NO_MASTER_KEY,
    features({ body: encrypted({}, "longText") }),
    /master key/i,
  ],
  // AES-GCM ciphertext is non-deterministic: an equality filter would never match and a
  // unique index could never detect a duplicate plaintext.
  [
    "an encrypted field is also filterable",
    { ENCRYPTION_KEY: "test-key" },
    features({ secret: encrypted({ filterable: true }) }),
    /secret.*encrypted and filterable/i,
  ],
  [
    "a unique index covers an encrypted column",
    { ENCRYPTION_KEY: "test-key" },
    features({ secret: encrypted({}) }, { indexes: [{ columns: ["secret"], unique: true }] }),
    /secret.*encrypted.*unique index/i,
  ],
])("throws at boot when %s", async (_name, env, app, message) => {
  await withEnv(env, () => {
    expect(() => validateBoot(app)).toThrow(message);
  });
});

describe("entityFieldCipher option", () => {
  const app = () => withBootValidatorFixture(features({ apiKey: encrypted({}) }));

  test("a runner-provided cipher satisfies encrypted fields without any env KEK", () => {
    const cipher = createTestEnvelopeCipher(Buffer.alloc(32, 7).toString("base64"));
    expect(() => validateBootRaw(app(), { env: {}, entityFieldCipher: cipher })).not.toThrow();
  });

  test("without the cipher and without an env KEK the error names both ways out", () => {
    expect(() => validateBootRaw(app(), { env: {} })).toThrow(
      /KUMIKO_SECRETS_MASTER_KEY_V1.*masterKey/s,
    );
  });
});
