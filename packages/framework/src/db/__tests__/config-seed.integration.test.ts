// Config seeds run at every boot: each value is created once and never overwritten afterwards.

import { expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import type { ConfigSeedDef } from "@cosmicdrift/kumiko-types/config";
import {
  createEntity,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { EnvelopeCipher } from "../../secrets/envelope-cipher.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { seedConfigValues } from "../config-seed.ts";
import { dbStage, entityStore, plainText, requiredText } from "./db-stage.ts";

const entity = createEntity({
  name: "config-value",
  fields: { key: requiredText, value: plainText, userId: plainText },
  indexes: [{ unique: true, columns: ["key", "tenantId", "userId"], name: "seeded_config_unique" }],
});
const registry = createRegistry([
  defineFeature("seeded", (r) => {
    r.config({
      keys: {
        serviceUrl: createSystemConfig("text", { default: "https://default.example.com" }),
        maxUpload: createTenantConfig("number", { default: 10 }),
        stripeKey: createTenantConfig("text", { encrypted: true }),
        theme: createUserConfig("text", { default: "blue" }),
      },
    });
  }),
]);
const stage = dbStage({ entities: [entity] });
const values = entityStore(stage, entity);
const { tenantId } = TestUsers.otherTenant;

const seed = (seeds: readonly ConfigSeedDef[], cipher?: EnvelopeCipher) =>
  seedConfigValues(seeds, values.table, entity, registry, stage.unscopedDb, cipher);

const SERVICE_URL = { key: "seeded:config:service-url", value: "https://prod.example.com" };
const MAX_UPLOAD = { key: "seeded:config:max-upload", value: 50 };
const THEME = { key: "seeded:config:theme", value: "dark" };
const STRIPE_KEY = { key: "seeded:config:stripe-key", value: "sk_live_secret_token" };

// A user's row under the system tenant would never be found by the lookup for that user.
test("system and tenant values belong to the system tenant, a user's to the user's", async () => {
  const seeds: ConfigSeedDef[] = [
    { ...SERVICE_URL, scope: "system" },
    { ...MAX_UPLOAD, scope: "tenant" },
    { ...THEME, scope: "user", tenantId, userId: "u-123" },
  ];

  expect(await seed(seeds)).toEqual({ created: 3, skipped: 0 });

  expect(await values.rows({ key: SERVICE_URL.key })).toMatchObject([
    { tenantId: SYSTEM_TENANT_ID, userId: null, value: '"https://prod.example.com"' },
  ]);
  expect(await values.rows({ key: MAX_UPLOAD.key })).toMatchObject([
    { tenantId: SYSTEM_TENANT_ID, userId: null, value: "50" },
  ]);
  expect(await values.rows({ key: THEME.key })).toMatchObject([
    { tenantId, userId: "u-123", value: '"dark"' },
  ]);
  expect(await values.rows()).toHaveLength(3);
  expect(await values.events()).toHaveLength(3);
});

test("a second boot skips the seed and keeps the stored value, even a changed one", async () => {
  expect(await seed([{ ...MAX_UPLOAD, scope: "tenant" }])).toEqual({ created: 1, skipped: 0 });
  expect(await seed([{ ...MAX_UPLOAD, scope: "tenant" }])).toEqual({ created: 0, skipped: 1 });
  expect(await seed([{ ...MAX_UPLOAD, value: 999 }])).toEqual({ created: 0, skipped: 1 });

  expect(await values.rows()).toMatchObject([{ value: "50" }]);
});

test("two boots at once create the value once", async () => {
  const results = await Promise.all([seed([SERVICE_URL]), seed([SERVICE_URL])]);

  expect(results.toSorted((a, b) => b.created - a.created)).toEqual([
    { created: 1, skipped: 0 },
    { created: 0, skipped: 1 },
  ]);
  expect(await values.rows()).toHaveLength(1);
});

test("an encrypted value is stored as ciphertext the cipher reads back", async () => {
  const cipher = createTestEnvelopeCipher();
  expect(await seed([STRIPE_KEY], cipher)).toEqual({ created: 1, skipped: 0 });

  const [row] = await values.rows();
  const stored = String(row?.["value"]);
  expect(stored).not.toContain(STRIPE_KEY.value);
  expect(JSON.parse(await cipher.decrypt(stored))).toBe(STRIPE_KEY.value);
});

test.each<[string, ConfigSeedDef, RegExp]>([
  [
    "a user's value without a tenant",
    { ...THEME, scope: "user", userId: "u-1" },
    /user-scope seed.*requires both tenantId and userId.*scope: "user"/,
  ],
  ["an encrypted value without a cipher", STRIPE_KEY, /encrypted but no EnvelopeCipher/],
])("%s stops the boot", async (_, refusedSeed, message) => {
  await expect(seed([refusedSeed])).rejects.toThrow(message);
  expect(await values.rows()).toEqual([]);
});

test("an unknown key is skipped, no seeds do nothing", async () => {
  const unknown = { key: "seeded:config:nonexistent", value: "nope" };
  expect(await seed([unknown])).toEqual({ created: 0, skipped: 1 });
  expect(await seed([])).toEqual({ created: 0, skipped: 0 });
  expect(await values.rows()).toEqual([]);
});
