import { AuthHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  ensureBootstrapAdminRoles,
  type SeedAdminOptions,
  seedAdminGuarded,
  seedBootstrapAdmin,
  seedReleaseProbeAccount,
  seedTenant,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  BOOTSTRAP_ADMIN_EMAIL_ENV,
  RELEASE_PROBE_EMAIL_ENV,
  RELEASE_PROBE_PASSWORD_ENV,
} from "@cosmicdrift/kumiko-bundled-features/foundation-shared";
import { hashPassword } from "@cosmicdrift/kumiko-bundled-features/shared";
import { UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type Registry,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { isVersionConflict } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import type { Dispatcher } from "@cosmicdrift/kumiko-framework/pipeline";
import { parseTenantId, type TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import { isTransientConnectionError } from "../boot/wait-for-database.ts";
import type { ProdSeedEntry } from "../run-prod-app.ts";

const log = createFallbackLogger("seed-shortcuts");

export type ProdSeedTenant = {
  /** Default: `DEMO_TENANT_ID` from the env. */
  readonly id?: string;
  readonly key: string;
  readonly name: string;
};

type SeededAccountOptions = {
  readonly displayName?: string;
  /** Membership roles in the tenant. */
  readonly roles?: readonly string[];
  readonly emailVerified?: boolean;
};

/** Declarative boot seeds, all idempotent (existing users keep their roles).
 *  Need `auth`; run right after `auth.admin`, before `run`.
 *  - `demoTenant`: the tenant the demo accounts belong to.
 *  - `demoAdminFromEnv`: `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD`, member of
 *    `demoTenant` with `Admin` + `TenantAdmin` (default). Replaces `auth.admin`.
 *  - `sysadminFromEnv`: `DEMO_SYSADMIN_EMAIL` / `DEMO_SYSADMIN_PASSWORD`, global
 *    role `SystemAdmin`, email verified, member of `tenant` (default
 *    `demoTenant`) with role `User` (default).
 *  - `bootstrapAdminFromEnv`: `KUMIKO_BOOTSTRAP_ADMIN_EMAIL` (no seed while unset) becomes an
 *    admin WITHOUT a password in `tenant` (default `demoTenant`) with `Admin` + `TenantAdmin`
 *    and the global role `SystemAdmin`; it sets its password via password reset. One-shot:
 *    skipped when the account already has a password or the tenant already has another member.
 *    With `sendSetPasswordMail`, a newly created account gets one set-password mail.
 *  - `releaseProbeFromEnv`: `KUMIKO_RELEASE_PROBE_EMAIL` / `KUMIKO_RELEASE_PROBE_PASSWORD` (no
 *    seed while both are unset), a verified account without global roles, member of `tenant` with
 *    `roles`, for a post-deploy check. A changed password replaces the stored one and ends the old
 *    sessions, unless the account has global roles, a membership outside `tenant` or other roles
 *    there than `roles`: roles are only set when the account is created.
 *    A failing seed is logged and never stops the app.
 *  - `run`: free seed functions, same contract as the array form.
 *
 *  @example
 *  seeds: {
 *    demoTenant: { key: "demo", name: "Demo" },
 *    demoAdminFromEnv: true,
 *    sysadminFromEnv: true,
 *    run: [seedDemoData],
 *  }
 */
export type ProdSeedsConfig = {
  readonly demoTenant?: ProdSeedTenant;
  readonly demoAdminFromEnv?: boolean | SeededAccountOptions;
  readonly sysadminFromEnv?:
    | boolean
    | (SeededAccountOptions & { readonly tenant?: ProdSeedTenant });
  readonly bootstrapAdminFromEnv?:
    | boolean
    | (SeededAccountOptions & {
        readonly tenant?: ProdSeedTenant;
        readonly globalRoles?: readonly string[];
        /** Every boot, add `roles` the owner's existing membership lacks (additive, never removes). */
        readonly ensureRoles?: boolean;
        /** After the account was created in this boot, send it one set-password mail (valid 72 h) so the
         *  owner can set a password without "Forgot password?". No-op without the
         *  password-reset flow (needs `mail` + `auth.mail`); a send failure never aborts the boot. */
        readonly sendSetPasswordMail?: boolean;
      });
  readonly releaseProbeFromEnv?: {
    readonly tenant: ProdSeedTenant & { readonly id: string };
    readonly roles: readonly string[];
  };
  readonly run?: readonly ProdSeedEntry[];
};

/** Runs after the boot dispatcher exists; seeds only have a db when they run. */
export type SeedFollowUp = (deps: {
  readonly dispatcher: Pick<Dispatcher, "write">;
  readonly registry: Registry;
}) => Promise<void>;

export type DbSeedFn = (db: DbConnection) => Promise<SeedFollowUp | undefined>;

const OWNER_WITHOUT_MAIL_HINT =
  "bootstrap admin: the owner has no password yet and the set-password mail may not have been delivered; use Forgot password";

function sendSetPasswordMail(email: string, tenantId: TenantId): SeedFollowUp {
  return async ({ dispatcher, registry }) => {
    if (!registry.getWriteHandler(AuthHandlers.requestInitialPassword)) {
      log.error(`${OWNER_WITHOUT_MAIL_HINT} (no password-reset flow configured)`);
      return;
    }
    try {
      const result = await dispatcher.write(
        AuthHandlers.requestInitialPassword,
        { email },
        // System-only handler: an anonymous caller must not be able to mint its 72 h token.
        createSystemUser(tenantId),
      );
      if (!result.isSuccess) {
        log.error(`${OWNER_WITHOUT_MAIL_HINT} (${result.error.code})`);
      }
    } catch (error) {
      // Name only: the message of a transport error can carry the recipient address.
      log.error(`${OWNER_WITHOUT_MAIL_HINT} (${error instanceof Error ? error.name : "unknown"})`);
    }
  };
}

const DEFAULT_DEMO_ADMIN_ROLES = ["Admin", ROLES.TenantAdmin] as const;
const DEFAULT_SYSADMIN_TENANT_ROLES = ["User"] as const;

type ResolvedTenant = { readonly id: TenantId; readonly key: string; readonly name: string };

function resolveTenant(
  tenant: ProdSeedTenant,
  envSource: Record<string, string | undefined>,
  label: string,
): ResolvedTenant {
  const rawId = tenant.id ?? envSource["DEMO_TENANT_ID"];
  const id = parseTenantId(rawId);
  if (id === null) {
    throw new Error(
      `[runProdApp] seeds.${label} needs a UUID id (option or DEMO_TENANT_ID), got ${rawId === undefined ? "nothing" : "an invalid value"}.`,
    );
  }
  return { id, key: tenant.key, name: tenant.name };
}

function requireAccountEnv(
  envSource: Record<string, string | undefined>,
  emailKey: string,
  passwordKey: string,
  label: string,
): { readonly email: string; readonly password: string } {
  const email = envSource[emailKey];
  const password = envSource[passwordKey];
  if (!email || !password) {
    const missing = [emailKey, passwordKey].filter((key) => !envSource[key]);
    throw new Error(`[runProdApp] seeds.${label} is missing ${missing.join(", ")}.`);
  }
  return { email, password };
}

function accountOptions(value: boolean | SeededAccountOptions): SeededAccountOptions {
  return typeof value === "object" ? value : {};
}

function membershipOf(tenant: ResolvedTenant, roles: readonly string[]) {
  return { tenantId: tenant.id, tenantKey: tenant.key, tenantName: tenant.name, roles };
}

function seedAccount(admin: SeedAdminOptions): DbSeedFn {
  return async (db) => {
    // Operator-created account, not a self-registration: under emailVerificationMode "strict"
    // an unverified seed account could never log in. An explicit `emailVerified` still overrides.
    await seedAdminGuarded(db, { emailVerified: true, ...admin });
    return undefined;
  };
}

function buildDemoAdminSeed(
  value: boolean | SeededAccountOptions,
  demoTenant: ResolvedTenant | undefined,
  envSource: Record<string, string | undefined>,
): DbSeedFn {
  if (!demoTenant) {
    throw new Error("[runProdApp] seeds.demoAdminFromEnv needs seeds.demoTenant.");
  }
  const options = accountOptions(value);
  const account = requireAccountEnv(
    envSource,
    "DEMO_ADMIN_EMAIL",
    "DEMO_ADMIN_PASSWORD",
    "demoAdminFromEnv",
  );
  return seedAccount({
    ...account,
    displayName: options.displayName ?? "Admin",
    memberships: [membershipOf(demoTenant, options.roles ?? DEFAULT_DEMO_ADMIN_ROLES)],
    ...(options.emailVerified !== undefined && { emailVerified: options.emailVerified }),
  });
}

function buildSysadminSeed(
  value: NonNullable<ProdSeedsConfig["sysadminFromEnv"]>,
  demoTenant: ResolvedTenant | undefined,
  envSource: Record<string, string | undefined>,
): DbSeedFn {
  const options = typeof value === "object" ? value : {};
  const tenant = options.tenant
    ? resolveTenant(options.tenant, envSource, "sysadminFromEnv.tenant")
    : demoTenant;
  if (!tenant) {
    throw new Error(
      "[runProdApp] seeds.sysadminFromEnv needs seeds.demoTenant or sysadminFromEnv.tenant for its login membership.",
    );
  }
  const account = requireAccountEnv(
    envSource,
    "DEMO_SYSADMIN_EMAIL",
    "DEMO_SYSADMIN_PASSWORD",
    "sysadminFromEnv",
  );
  // Verified by default: with strict verification an undelivered mail would
  // otherwise lock out the only SystemAdmin.
  return seedAccount({
    ...account,
    displayName: options.displayName ?? "Sysadmin",
    globalRoles: [ROLES.SystemAdmin],
    emailVerified: options.emailVerified ?? true,
    memberships: [membershipOf(tenant, options.roles ?? DEFAULT_SYSADMIN_TENANT_ROLES)],
  });
}

function buildBootstrapAdminSeed(
  value: NonNullable<ProdSeedsConfig["bootstrapAdminFromEnv"]>,
  demoTenant: ResolvedTenant | undefined,
  envSource: Record<string, string | undefined>,
): DbSeedFn | undefined {
  const options = typeof value === "object" ? value : {};
  const tenant = options.tenant
    ? resolveTenant(options.tenant, envSource, "bootstrapAdminFromEnv.tenant")
    : demoTenant;
  if (!tenant) {
    throw new Error(
      "[runProdApp] seeds.bootstrapAdminFromEnv needs seeds.demoTenant or bootstrapAdminFromEnv.tenant for its membership.",
    );
  }
  const email = envSource[BOOTSTRAP_ADMIN_EMAIL_ENV];
  if (!email) return undefined;
  const membershipRoles = options.roles ?? DEFAULT_DEMO_ADMIN_ROLES;
  const admin: SeedAdminOptions = {
    email,
    displayName: options.displayName ?? "Admin",
    globalRoles: options.globalRoles ?? [ROLES.SystemAdmin],
    emailVerified: options.emailVerified ?? true,
    memberships: [membershipOf(tenant, membershipRoles)],
  };
  // waitUntilDatabaseReachable re-runs the seeds after a transient connection error; the retry
  // finds the row the first attempt inserted, so "created" must outlive the attempt.
  let createdInThisProcess = false;
  return async (db) => {
    const seeded = await seedBootstrapAdmin(db, admin);
    if ("created" in seeded && seeded.created) createdInThisProcess = true;
    if (options.ensureRoles) {
      await ensureBootstrapAdminRoles(db, { email, tenantId: tenant.id, roles: membershipRoles });
    }
    // Only the process that inserted the account mails: a later boot (pod restart, rolling
    // deploy) builds a fresh seed fn, finds the row and stays silent, so no extra state is needed.
    if (options.sendSetPasswordMail && createdInThisProcess) {
      return sendSetPasswordMail(email, tenant.id);
    }
    // A passwordless owner of an earlier boot whose mail never went out (killed before the follow-up
    // ran) is not detectable here, so every boot that finds it passwordless says so.
    if (options.sendSetPasswordMail && "created" in seeded) log.warn(OWNER_WITHOUT_MAIL_HINT);
    return undefined;
  };
}

// The probe must never keep the app from starting: its own check turns red instead.
// Code or name only, a message can carry the probe address.
function logProbeFailure(cause: string): void {
  log.error(`release probe seed failed (${cause})`);
}

function causeOf(error: unknown): string {
  return errorCodeOf(error) ?? (error instanceof Error ? error.name : "unknown");
}

function replaceProbePassword(
  account: { readonly id: string; readonly version: number },
  password: string,
): SeedFollowUp {
  return async ({ dispatcher }) => {
    try {
      const result = await dispatcher.write(
        UserHandlers.update,
        {
          id: account.id,
          version: account.version,
          changes: { passwordHash: await hashPassword(password) },
        },
        createSystemUser(SYSTEM_TENANT_ID),
      );
      if (result.isSuccess) return;
      const { code } = result.error;
      // A version conflict means another replica replaced it first.
      if (!isVersionConflict(result)) logProbeFailure(code);
    } catch (error) {
      logProbeFailure(causeOf(error));
    }
  };
}

function buildReleaseProbeSeed(
  value: NonNullable<ProdSeedsConfig["releaseProbeFromEnv"]>,
  envSource: Record<string, string | undefined>,
): DbSeedFn | undefined {
  const tenantId = parseTenantId(value.tenant.id);
  if (tenantId === null) {
    throw new Error("[runProdApp] seeds.releaseProbeFromEnv.tenant needs a UUID id.");
  }
  if (!envSource[RELEASE_PROBE_EMAIL_ENV] && !envSource[RELEASE_PROBE_PASSWORD_ENV]) {
    return undefined;
  }
  const account = requireAccountEnv(
    envSource,
    RELEASE_PROBE_EMAIL_ENV,
    RELEASE_PROBE_PASSWORD_ENV,
    "releaseProbeFromEnv",
  );
  const tenant = { id: tenantId, key: value.tenant.key, name: value.tenant.name };
  const admin = {
    ...account,
    displayName: "Release probe",
    emailVerified: true,
    memberships: [membershipOf(tenant, value.roles)],
  };
  return async (db) => {
    try {
      const outdated = await seedReleaseProbeAccount(db, admin);
      return outdated && replaceProbePassword(outdated, account.password);
    } catch (error) {
      // The boot waits for the database and runs the seeds again.
      if (isTransientConnectionError(error)) throw error;
      logProbeFailure(causeOf(error));
      return undefined;
    }
  };
}

/** Validates env and options at boot (before any connection) and returns the
 *  seeds to run once the database is up. */
export function resolveSeedShortcuts(
  seeds: ProdSeedsConfig,
  deps: {
    readonly envSource: Record<string, string | undefined>;
    readonly hasAuth: boolean;
    readonly hasAuthAdmin: boolean;
  },
): readonly DbSeedFn[] {
  const wantsAccounts =
    Boolean(seeds.demoAdminFromEnv) ||
    Boolean(seeds.sysadminFromEnv) ||
    Boolean(seeds.bootstrapAdminFromEnv) ||
    Boolean(seeds.releaseProbeFromEnv);
  if ((wantsAccounts || seeds.demoTenant) && !deps.hasAuth) {
    throw new Error(
      "[runProdApp] seeds.demoTenant / demoAdminFromEnv / sysadminFromEnv / bootstrapAdminFromEnv / releaseProbeFromEnv need `auth` (user, tenant and auth-email-password features).",
    );
  }
  if (seeds.demoAdminFromEnv && deps.hasAuthAdmin) {
    throw new Error(
      "[runProdApp] seeds.demoAdminFromEnv and auth.admin both seed the admin — keep one.",
    );
  }
  const demoTenant = seeds.demoTenant
    ? resolveTenant(seeds.demoTenant, deps.envSource, "demoTenant")
    : undefined;
  const result: DbSeedFn[] = [];
  if (demoTenant) {
    result.push(async (db) => {
      await seedTenant(db, demoTenant);
      return undefined;
    });
  }
  if (seeds.demoAdminFromEnv) {
    result.push(buildDemoAdminSeed(seeds.demoAdminFromEnv, demoTenant, deps.envSource));
  }
  if (seeds.sysadminFromEnv) {
    result.push(buildSysadminSeed(seeds.sysadminFromEnv, demoTenant, deps.envSource));
  }
  if (seeds.bootstrapAdminFromEnv) {
    const bootstrapSeed = buildBootstrapAdminSeed(
      seeds.bootstrapAdminFromEnv,
      demoTenant,
      deps.envSource,
    );
    if (bootstrapSeed) result.push(bootstrapSeed);
  }
  if (seeds.releaseProbeFromEnv) {
    const probeSeed = buildReleaseProbeSeed(seeds.releaseProbeFromEnv, deps.envSource);
    if (probeSeed) result.push(probeSeed);
  }
  return result;
}
