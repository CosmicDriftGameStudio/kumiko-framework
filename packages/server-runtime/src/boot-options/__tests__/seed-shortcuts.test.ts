import { describe, expect, test } from "bun:test";
import { assertUniqueBootSeedKeys } from "../../boot/keyed-boot-seeds.ts";
import { isSeedFnList } from "../resolve-boot-options.ts";
import { type ProdSeedsConfig, resolveSeedShortcuts } from "../seed-shortcuts.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000310";
const ENV = {
  DEMO_TENANT_ID: TENANT_ID,
  DEMO_ADMIN_EMAIL: "admin@demo.example",
  DEMO_ADMIN_PASSWORD: "admin-password-1234",
  DEMO_SYSADMIN_EMAIL: "sys@demo.example",
  DEMO_SYSADMIN_PASSWORD: "sys-password-12345",
};
const CREATOR_ENV = { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "creator@example.com" };
const demoTenant = { key: "demo", name: "Demo" };
const tenant = { id: TENANT_ID, key: "app", name: "App" };

type SeedDeps = Parameters<typeof resolveSeedShortcuts>[1];
const withoutAuth = { hasAuth: false, hasAuthAdmin: false };
const withAuth = { hasAuth: true, hasAuthAdmin: false };
const withAuthAdmin = { hasAuth: true, hasAuthAdmin: true };

describe("resolveSeedShortcuts", () => {
  test.each<[string, ProdSeedsConfig, SeedDeps, RegExp]>([
    [
      "sysadminFromEnv without auth",
      { sysadminFromEnv: true },
      { ...withoutAuth, envSource: ENV },
      /need `auth`/,
    ],
    [
      "demoAdminFromEnv next to auth.admin",
      { demoTenant, demoAdminFromEnv: true },
      { ...withAuthAdmin, envSource: ENV },
      /keep one/,
    ],
    [
      "demoTenant without an id or DEMO_TENANT_ID",
      { demoTenant },
      { ...withAuth, envSource: {} },
      /UUID id/,
    ],
    [
      "an account with a missing env variable",
      { demoTenant, sysadminFromEnv: true },
      { ...withAuth, envSource: { DEMO_TENANT_ID: TENANT_ID, DEMO_SYSADMIN_EMAIL: "s@x" } },
      /DEMO_SYSADMIN_PASSWORD/,
    ],
    [
      "demoAdminFromEnv without demoTenant",
      { demoAdminFromEnv: true },
      { ...withAuth, envSource: ENV },
      /needs seeds.demoTenant/,
    ],
    [
      "bootstrapAdminFromEnv without any tenant",
      { bootstrapAdminFromEnv: true },
      { ...withAuth, envSource: CREATOR_ENV },
      /needs seeds.demoTenant or bootstrapAdminFromEnv.tenant/,
    ],
    [
      "bootstrapAdminFromEnv without auth",
      { bootstrapAdminFromEnv: { tenant } },
      { ...withoutAuth, envSource: CREATOR_ENV },
      /need `auth`/,
    ],
  ])("%s is refused", (_case, seeds, deps, message) => {
    expect(() => resolveSeedShortcuts(seeds, deps)).toThrow(message);
  });

  test.each<[string, ProdSeedsConfig, SeedDeps, number]>([
    [
      "tenant, admin and sysadmin yield one seed each",
      { demoTenant, demoAdminFromEnv: true, sysadminFromEnv: true },
      { ...withAuth, envSource: ENV },
      3,
    ],
    [
      "bootstrapAdminFromEnv falls back to demoTenant",
      { demoTenant: tenant, bootstrapAdminFromEnv: true },
      { ...withAuth, envSource: CREATOR_ENV },
      2,
    ],
    [
      "an unset bootstrap email yields no seed and no error",
      { bootstrapAdminFromEnv: { tenant } },
      { ...withAuth, envSource: {} },
      0,
    ],
    [
      "an empty bootstrap email yields no seed and no error",
      { bootstrapAdminFromEnv: { tenant } },
      { ...withAuth, envSource: { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "" } },
      0,
    ],
    [
      "bootstrapAdminFromEnv may sit next to auth.admin",
      { bootstrapAdminFromEnv: { tenant } },
      { ...withAuthAdmin, envSource: CREATOR_ENV },
      1,
    ],
  ])("%s", (_case, seeds, deps, seedCount) => {
    expect(resolveSeedShortcuts(seeds, deps)).toHaveLength(seedCount);
  });
});

describe("seed lists with keyed seeds", () => {
  const keyed = { key: "backfill", run: async (): Promise<"done"> => "done" } as const;

  test("a list mixing functions and keyed seeds is a seed list, a config object is not", () => {
    expect(isSeedFnList([async () => undefined, keyed])).toBe(true);
    expect(isSeedFnList({ run: [keyed] })).toBe(false);
  });

  test("duplicate and empty keys are refused", () => {
    expect(() => assertUniqueBootSeedKeys([keyed, { ...keyed }])).toThrow(
      /key "backfill" is used by more than one seed/,
    );
    expect(() => assertUniqueBootSeedKeys([{ ...keyed, key: "" }])).toThrow(/must not be empty/);
    expect(() => assertUniqueBootSeedKeys([keyed, { ...keyed, key: "other" }])).not.toThrow();
  });
});
