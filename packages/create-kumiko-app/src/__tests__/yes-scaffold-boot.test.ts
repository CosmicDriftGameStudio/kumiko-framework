// issue-1174: `bun create kumiko-app <name> --yes` resolves the recommended
// feature set through the manifest's `requires` graph (dep-resolver.ts), not
// through hand-written app composition. That graph can pull in a feature
// (here: user-data-rights, transitively via user-profile) whose boot-time
// obligations (an EXT_USER_DATA hook per PII entity) no OTHER auto-included
// feature satisfies — cli.test.ts's file-existence checks can't catch that,
// only actually booting the resolved set through validateBoot can.

import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { frameworkCoreEnvSchema } from "@cosmicdrift/kumiko-dev-server";
import { requireKmsWiring, resolveKmsWiring } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createRegistry,
  type FeatureDefinition,
  type TenantId,
  validateBoot as validateBootRaw,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  type ComposedEnvSchema,
  composeEnvSchema,
  type KumikoBootError,
} from "@cosmicdrift/kumiko-framework/env";
import { runProdApp } from "@cosmicdrift/kumiko-server-runtime";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { resolveDeps } from "../dep-resolver";
import { scaffoldEntryFor } from "../feature-constructors";
import { loadManifest } from "../manifest";
import { buildChoices } from "../picker";
import { scaffoldForDescribe, UNREACHABLE_SERVICES_ENV } from "./_scaffolded-app";

function validateBoot(features: readonly FeatureDefinition[]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

async function instantiateResolved(names: readonly string[]): Promise<FeatureDefinition[]> {
  const instances: FeatureDefinition[] = [];
  for (const name of names) {
    const entry = scaffoldEntryFor(name, "test-app");
    if (!entry) continue; // mirrors index.ts:47-49 — auto-mounted core deps have no entry
    const mod = (await import(entry.importPath)) as Record<string, unknown>;
    const exp = mod[entry.exportName];
    if (typeof exp === "function") {
      instances.push((exp as (...args: unknown[]) => FeatureDefinition)(...(entry.callArgs ?? [])));
    } else {
      instances.push(exp as FeatureDefinition);
    }
  }
  return instances;
}

describe("--yes resolved set boots (issue-1174 regression)", () => {
  const manifest = loadManifest();
  const recommended = buildChoices(manifest)
    .filter((c) => c.recommended)
    .map((c) => c.name);
  const resolved = resolveDeps(recommended, manifest);

  test("resolves user-data-rights-defaults alongside the transitively-pulled user-data-rights", () => {
    expect(resolved.featureNames).toContain("user-data-rights");
    expect(resolved.featureNames).toContain("user-data-rights-defaults");
  });

  test("the resolved --yes feature set boots without the GDPR PII-hook-coverage error", async () => {
    // sessions (auto-included) pulls auth-foundation; allows zero
    // tokenVerifier when sessionStore is mounted — PAT stays opt-in.
    expect(resolved.featureNames).not.toContain("personal-access-tokens");
    const instances = await instantiateResolved(resolved.featureNames);
    const composed = composeFeatures(instances, { includeBundled: true });
    expect(() => validateBoot(composed)).not.toThrow();
    expect(() => createRegistry(composed)).not.toThrow();
  });
});

// A scaffold that adds a mail transport next to user-data-rights lets the
// default GDPR mails go out, which the boot rule
// user-data-rights/mail-app-name-missing only allows with mailDefaults.appName.
describe("user-data-rights with a mail transport boots", () => {
  test("the --yes set plus mail-transport-inmemory passes validateBoot", async () => {
    const manifest = loadManifest();
    const recommended = buildChoices(manifest)
      .filter((c) => c.recommended)
      .map((c) => c.name);
    const resolved = resolveDeps([...recommended, "mail-transport-inmemory"], manifest);
    expect(resolved.featureNames).toContain("user-data-rights");
    expect(resolved.featureNames).toContain("mail-transport-inmemory");
    const instances = await instantiateResolved(resolved.featureNames);
    const composed = composeFeatures(instances, { includeBundled: true });
    expect(() => validateBoot(composed)).not.toThrow();
  });
});

// validateBoot/createRegistry above never reach
// runProdApp's PII boot gate (assertPiiBootInvariants) — it's not part of
// validateBoot, it runs a step later. The --yes set mounts PII-annotated
// entities (user, tenant-invitation, fileRef via user-data-rights), so the
// generated bin/main.ts must wire kms/allowPlaintextPii or the first
// `bun run boot` throws BOOT ABORTED. This drives the SAME resolved feature
// set through the actual runProdApp (KUMIKO_DRY_RUN_ENV=boot — no DB/Redis
// connect) to pin both halves of the fix.
describe("--yes resolved set through runProdApp's PII boot gate (issue-2330 regression)", () => {
  const manifest = loadManifest();
  const recommended = buildChoices(manifest)
    .filter((c) => c.recommended)
    .map((c) => c.name);
  const resolved = resolveDeps(recommended, manifest);

  const auth = {
    admin: {
      email: "admin@test.local",
      password: "test-admin-password-0001",
      displayName: "Admin",
      memberships: [
        {
          tenantId: "93238e36-e2e5-4e2e-8be4-00004739a98c" as TenantId,
          tenantKey: "test",
          tenantName: "test",
          roles: ["TenantAdmin" as const],
        },
      ],
    },
  };

  async function bootWithWiring(wiring: Record<string, unknown>) {
    const instances = await instantiateResolved(resolved.featureNames);
    const bootFeatures = composeFeatures(instances, { includeBundled: true });
    const envSchema = composeEnvSchema({ core: frameworkCoreEnvSchema, features: bootFeatures });
    return runProdApp({
      features: instances,
      envSchema,
      autoListen: false,
      migrations: false,
      auth,
      envSource: {
        KUMIKO_DRY_RUN_ENV: "boot",
        ...UNREACHABLE_SERVICES_ENV,
      },
      ...wiring,
    });
  }

  test("without kms/allowPlaintextPii wiring, boot aborts (pins the bug this issue reports)", async () => {
    await expect(bootWithWiring({})).rejects.toThrow(
      /BOOT ABORTED.*user.*tenant-invitation.*fileRef/s,
    );
  });

  test("requireKmsWiring throws the required-trio error when the trio is empty", () => {
    expect(() =>
      requireKmsWiring(
        {},
        {
          logPrefix: "[test]",
          plaintextReason: "should-not-fallback",
        },
      ),
    ).toThrow(
      "[test] PLATFORM_KEK / SUBJECT_KEYS_DATABASE_URL / KUMIKO_BLIND_INDEX_KEY are required here",
    );
  });

  test("with resolveKmsWiring's fallback (generated bin/main.ts non-prod path), boot succeeds", async () => {
    // Empty object, not process.env: a dev machine with the real trio set
    // would otherwise flip this into the ActiveKmsWiring branch and the test
    // would stop exercising the plaintext fallback it's meant to pin.
    const kmsWiring = resolveKmsWiring(
      {},
      {
        logPrefix: "[test]",
        plaintextReason: "no PLATFORM_KEK / SUBJECT_KEYS_DATABASE_URL / KUMIKO_BLIND_INDEX_KEY set",
      },
    );
    expect(kmsWiring).toHaveProperty("allowPlaintextPii");
    const handle = await bootWithWiring(kmsWiring);
    expect(handle).toBeDefined();
  });

  test("generated .env.example's unset trio (empty string, not absent) still resolves to the plaintext fallback", async () => {
    // dotenv turns `PLATFORM_KEK=` into process.env.PLATFORM_KEK === "" — the
    // actual value a user gets from `cp .env.example .env` without filling it
    // in. resolveKmsWiring reads raw env (not the zod-validated envSchema),
    // and Boolean("") === Boolean(undefined), so this must behave identically
    // to the {} case above.
    const kmsWiring = resolveKmsWiring({
      PLATFORM_KEK: "",
      SUBJECT_KEYS_DATABASE_URL: "",
      KUMIKO_BLIND_INDEX_KEY: "",
    });
    expect(kmsWiring).toHaveProperty("allowPlaintextPii");
    const handle = await bootWithWiring(kmsWiring);
    expect(handle).toBeDefined();
  });
});

describe("the env contract of a generated app", () => {
  const scaffolded = scaffoldForDescribe();

  // Only the generated env contract (bin/env-schema.ts) and feature list (src/run-config.ts) go
  // through runProdApp's env gate; KMS, auth and the other options of bin/main.ts are pinned by
  // yes-scaffold-boot.integration.test.ts.
  async function runGeneratedEnvGate(envSource: Record<string, string>) {
    const { envSchema } = (await import(join(scaffolded.appDir, "bin/env-schema.ts"))) as {
      envSchema: ComposedEnvSchema;
    };
    const { APP_FEATURES } = (await import(join(scaffolded.appDir, "src/run-config.ts"))) as {
      APP_FEATURES: readonly FeatureDefinition[];
    };
    const stdoutLines: string[] = [];
    const reportedErrors: KumikoBootError[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      stdoutLines.push(args.map(String).join(" "));
    });
    try {
      await runProdApp({
        features: APP_FEATURES,
        envSchema,
        autoListen: false,
        migrations: false,
        bootErrorReporter: (err) => {
          reportedErrors.push(err);
        },
        envSource: {
          ...UNREACHABLE_SERVICES_ENV,
          ...envSource,
        },
      });
    } finally {
      logSpy.mockRestore();
    }
    return {
      stdout: stdoutLines.join("\n"),
      reportedText: reportedErrors.map((err) => err.format()).join("\n"),
      reportedErrorCount: reportedErrors.length,
    };
  }

  test("boot dry run without DEMO_ADMIN_PASSWORD reports no error and lists the variable as missing", async () => {
    const { stdout, reportedErrorCount } = await runGeneratedEnvGate({
      KUMIKO_DRY_RUN_ENV: "boot",
    });
    expect(reportedErrorCount).toBe(0);
    expect(stdout).toMatch(/^\s+DEMO_ADMIN_PASSWORD\s+\S+\s+required\s+missing$/m);
  });

  test("boot with an empty DEMO_ADMIN_PASSWORD reports an error naming the variable", async () => {
    const { reportedText, reportedErrorCount } = await runGeneratedEnvGate({
      KUMIKO_DRY_RUN_ENV: "boot",
      DEMO_ADMIN_PASSWORD: "",
    });
    expect(reportedErrorCount).toBe(1);
    expect(reportedText).toContain("DEMO_ADMIN_PASSWORD");
  });

  test(".env.example leaves DEMO_ADMIN_PASSWORD commented out, so a copied .env passes boot", () => {
    const example = readFileSync(join(scaffolded.appDir, ".env.example"), "utf-8");
    expect(example).toContain("# DEMO_ADMIN_PASSWORD=");
    expect(example).not.toMatch(/^DEMO_ADMIN_PASSWORD=/m);
  });

  test("KUMIKO_DRY_RUN_ENV=human renders the env inventory without the password set", async () => {
    const { stdout, reportedErrorCount } = await runGeneratedEnvGate({
      KUMIKO_DRY_RUN_ENV: "human",
    });
    expect(reportedErrorCount).toBe(0);
    expect(stdout).toContain("DEMO_ADMIN_PASSWORD");
  });
});

// A screen names its custom components by string; without the owning client plugin the
// generated app shows "... not registered" instead of e.g. the password form on /profile.
describe("--yes scaffold registers every component its screens name", () => {
  const app = scaffoldForDescribe();
  const manifest = loadManifest();

  function namedComponents(value: unknown, found: Set<string>): void {
    if (typeof value !== "object" || value === null) return;
    if ("__component" in value && typeof value.__component === "string") {
      found.add(value.__component);
    }
    for (const child of Object.values(value)) namedComponents(child, found);
  }

  async function registeredByClient(source: string): Promise<Set<string>> {
    const registered = new Set<string>();
    const imports = source.matchAll(/import \{([^}]+)\} from "(@cosmicdrift\/[^"]+\/web)"/g);
    for (const [, names = "", specifier = ""] of imports) {
      const mod = (await import(specifier)) as Record<string, unknown>;
      for (const name of names.split(",").map((part) => part.trim())) {
        // Only the plugins the entry actually mounts count.
        if (!name.endsWith("Client") || !source.includes(`${name}()`)) continue;
        const plugin = (mod[name] as () => Record<string, object | undefined>)();
        for (const slot of ["components", "columnRenderers", "extensionSectionComponents"]) {
          for (const key of Object.keys(plugin[slot] ?? {})) registered.add(key);
        }
      }
    }
    return registered;
  }

  test("no screen component is left without a client plugin", async () => {
    const recommended = buildChoices(manifest)
      .filter((c) => c.recommended)
      .map((c) => c.name);
    const instances = await instantiateResolved(resolveDeps(recommended, manifest).featureNames);
    const named = new Set<string>();
    for (const feature of composeFeatures(instances, { includeBundled: true })) {
      namedComponents(feature.screens, named);
    }
    expect(named).toContain("UserProfileChangePasswordSection");

    const registered = await registeredByClient(
      readFileSync(join(app.appDir, "src/client.tsx"), "utf8"),
    );

    expect([...named].filter((component) => !registered.has(component))).toEqual([]);
  });
});
