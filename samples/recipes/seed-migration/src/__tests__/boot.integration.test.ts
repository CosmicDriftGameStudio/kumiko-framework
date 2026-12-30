import { expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { bootApp } from "../boot.ts";

const DB = `kumiko_seedboot_${Date.now().toString(36)}`;
const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), createUserFeature(), createTenantFeature()],
  dbName: DB,
  rowLevelSecurity: "off",
}));

test("booting the app applies the seed migrations", async () => {
  const handle = await bootApp({
    migrations: false,
    rowLevelSecurity: "off",
    autoListen: false,
    kmsMode: { plaintextReason: "test: seed migrations, not crypto" },
    envSource: {
      DATABASE_URL: (process.env["TEST_DATABASE_URL"] ?? "").replace(/\/[^/]+$/, `/${DB}`),
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "test-seed-migration-secret-32-chars!",
      PORT: "0",
    },
  });

  // Stopped here because the suite drops the database before file-level hooks run.
  try {
    const tenants = await selectMany<{ key: string }>(stack.db, tenantTable, {});
    expect(tenants.map((tenant) => tenant.key).sort()).toEqual(["alice-corp", "beta-inc"]);
  } finally {
    await handle.stop();
  }
});
