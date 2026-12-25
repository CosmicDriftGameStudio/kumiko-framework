import { describe, expect, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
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
const probe = { releaseProbeFromEnv: { tenant, roles: ["User"] } };
const PROBE_ENV = {
  KUMIKO_RELEASE_PROBE_EMAIL: "probe@example.com",
  KUMIKO_RELEASE_PROBE_PASSWORD: "p".repeat(32),
};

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
    [
      "releaseProbeFromEnv without auth",
      probe,
      { ...withoutAuth, envSource: PROBE_ENV },
      /need `auth`/,
    ],
    [
      "releaseProbeFromEnv with only the email set",
      probe,
      { ...withAuth, envSource: { KUMIKO_RELEASE_PROBE_EMAIL: "probe@example.com" } },
      /is missing KUMIKO_RELEASE_PROBE_PASSWORD\.$/,
    ],
    [
      "releaseProbeFromEnv with only the password set",
      probe,
      { ...withAuth, envSource: { KUMIKO_RELEASE_PROBE_PASSWORD: "p".repeat(32) } },
      /is missing KUMIKO_RELEASE_PROBE_EMAIL\.$/,
    ],
    [
      "a release probe tenant without a UUID id, DEMO_TENANT_ID notwithstanding",
      { releaseProbeFromEnv: { tenant: { ...tenant, id: "" }, roles: ["User"] } },
      { ...withAuth, envSource: { ...PROBE_ENV, DEMO_TENANT_ID: TENANT_ID } },
      /releaseProbeFromEnv.tenant needs a UUID id/,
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
    ["unset release probe variables yield no seed", probe, { ...withAuth, envSource: {} }, 0],
    [
      "both release probe variables yield one seed",
      probe,
      { ...withAuth, envSource: PROBE_ENV },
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

describe("release probe seed at runtime", () => {
  const failingWith = (error: Error) => {
    const [seed] = resolveSeedShortcuts(probe, { ...withAuth, envSource: PROBE_ENV });
    const db = new Proxy({} as DbConnection, {
      get: () => {
        throw error;
      },
    });
    return seed?.(db);
  };

  test("a failing seed does not abort the boot", async () => {
    await expect(failingWith(new Error("broken"))).resolves.toBeUndefined();
  });

  test("a lost database connection is left to the boot's retry", async () => {
    const lost = Object.assign(new Error("lost"), { code: "ECONNRESET" });
    await expect(failingWith(lost)).rejects.toBe(lost);
  });
});
