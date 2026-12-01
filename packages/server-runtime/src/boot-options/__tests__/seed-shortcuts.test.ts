import { describe, expect, test } from "bun:test";
import { assertUniqueBootSeedKeys } from "../../boot/keyed-boot-seeds.ts";
import { isSeedFnList } from "../resolve-boot-options.ts";
import { resolveSeedShortcuts } from "../seed-shortcuts.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000310";
const ENV = {
  DEMO_TENANT_ID: TENANT_ID,
  DEMO_ADMIN_EMAIL: "admin@demo.example",
  DEMO_ADMIN_PASSWORD: "admin-password-1234",
  DEMO_SYSADMIN_EMAIL: "sys@demo.example",
  DEMO_SYSADMIN_PASSWORD: "sys-password-12345",
};
const withAuth = { hasAuth: true, hasAuthAdmin: false };

describe("resolveSeedShortcuts", () => {
  test("needs auth", () => {
    expect(() =>
      resolveSeedShortcuts(
        { sysadminFromEnv: true },
        { envSource: ENV, hasAuth: false, hasAuthAdmin: false },
      ),
    ).toThrow(/need `auth`/);
  });

  test("demoAdminFromEnv next to auth.admin is refused", () => {
    expect(() =>
      resolveSeedShortcuts(
        { demoTenant: { key: "demo", name: "Demo" }, demoAdminFromEnv: true },
        { envSource: ENV, hasAuth: true, hasAuthAdmin: true },
      ),
    ).toThrow(/keep one/);
  });

  test("demoTenant without an id or DEMO_TENANT_ID is refused", () => {
    expect(() =>
      resolveSeedShortcuts(
        { demoTenant: { key: "demo", name: "Demo" } },
        { ...withAuth, envSource: {} },
      ),
    ).toThrow(/UUID id/);
  });

  test("missing account env vars are named", () => {
    expect(() =>
      resolveSeedShortcuts(
        { demoTenant: { key: "demo", name: "Demo" }, sysadminFromEnv: true },
        { ...withAuth, envSource: { DEMO_TENANT_ID: TENANT_ID, DEMO_SYSADMIN_EMAIL: "s@x" } },
      ),
    ).toThrow(/DEMO_SYSADMIN_PASSWORD/);
  });

  test("demoAdminFromEnv needs demoTenant", () => {
    expect(() =>
      resolveSeedShortcuts({ demoAdminFromEnv: true }, { ...withAuth, envSource: ENV }),
    ).toThrow(/needs seeds.demoTenant/);
  });

  test("tenant, admin and sysadmin yield one seed each", () => {
    const seeds = resolveSeedShortcuts(
      {
        demoTenant: { key: "demo", name: "Demo" },
        demoAdminFromEnv: true,
        sysadminFromEnv: true,
      },
      { ...withAuth, envSource: ENV },
    );
    expect(seeds).toHaveLength(3);
  });
});

describe("bootstrapAdminFromEnv", () => {
  const tenant = { id: TENANT_ID, key: "app", name: "App" };
  const creatorEnv = { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "creator@example.com" };

  test("needs a tenant, from the option or demoTenant", () => {
    expect(() =>
      resolveSeedShortcuts({ bootstrapAdminFromEnv: true }, { ...withAuth, envSource: creatorEnv }),
    ).toThrow(/needs seeds.demoTenant or bootstrapAdminFromEnv.tenant/);
  });

  test("falls back to demoTenant", () => {
    const seeds = resolveSeedShortcuts(
      { demoTenant: tenant, bootstrapAdminFromEnv: true },
      { ...withAuth, envSource: creatorEnv },
    );
    expect(seeds).toHaveLength(2);
  });

  test("an unset or empty email yields no seed and no error", () => {
    for (const envSource of [{}, { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "" }]) {
      expect(
        resolveSeedShortcuts({ bootstrapAdminFromEnv: { tenant } }, { ...withAuth, envSource }),
      ).toHaveLength(0);
    }
  });

  test("needs auth", () => {
    expect(() =>
      resolveSeedShortcuts(
        { bootstrapAdminFromEnv: { tenant } },
        { envSource: creatorEnv, hasAuth: false, hasAuthAdmin: false },
      ),
    ).toThrow(/need `auth`/);
  });

  test("may sit next to auth.admin", () => {
    expect(
      resolveSeedShortcuts(
        { bootstrapAdminFromEnv: { tenant } },
        { envSource: creatorEnv, hasAuth: true, hasAuthAdmin: true },
      ),
    ).toHaveLength(1);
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
