import { describe, expect, spyOn, test } from "bun:test";
import { SUBSCRIPTION_WEBHOOK_PATH } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createInMemoryTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import * as stripeFeatureModule from "@cosmicdrift/kumiko-bundled-features/subscription-stripe";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { captureConsoleForEachTest } from "../../__tests__/captured-io.ts";
import { resolveBillingOption } from "../billing-option.ts";
import { resolveFileStorageOption } from "../file-storage-option.ts";
import { resolveMailOption } from "../mail-option.ts";
import { type BootOptionFields, resolveBootOptionWiring } from "../resolve-boot-options.ts";
import { resolveSearchOption, searchAdapterContext } from "../search-option.ts";

type Env = Record<string, string>;

const S3_ENV = {
  S3_BUCKET: "bucket",
  S3_REGION: "eu-central",
  S3_ACCESS_KEY: "access",
  S3_SECRET_KEY: "secret",
};
const MEILI_ENV = { MEILI_URL: "http://127.0.0.1:1", MEILI_MASTER_KEY: "test-key" };

const namesOf = (features: readonly FeatureDefinition[]) => features.map(({ name }) => name);

describe("mail option", () => {
  type MailTransport = Parameters<typeof resolveMailOption>[0]["transport"];
  const resolve = (transport: MailTransport, envSource: Env = {}, isProduction = false) =>
    resolveMailOption({ transport }, { isProduction, authMailFrom: undefined, envSource });

  test.each<[string, MailTransport, Env, boolean, RegExp]>([
    ['"smtp-env" without SMTP_HOST', "smtp-env", {}, false, /SMTP_HOST/],
    [
      '"smtp-env" with SMTP_USER but no SMTP_PASS',
      "smtp-env",
      { SMTP_HOST: "smtp.example", SMTP_USER: "u" },
      false,
      /SMTP_USER and SMTP_PASS/,
    ],
    ['"inmemory" in production', "inmemory", {}, true, /NODE_ENV=production/],
  ])("%s aborts", (_case, transport, env, isProduction, message) => {
    expect(() => resolve(transport, env, isProduction)).toThrow(message);
  });

  test('"smtp-env" with SMTP_HOST mounts channel-email', () => {
    expect(resolve("smtp-env", { SMTP_HOST: "smtp.example" }).feature.name).toBe("channel-email");
  });

  test("a transport object is used as is", () => {
    const transport = createInMemoryTransport();
    expect(resolve(transport).transport).toBe(transport);
  });
});

describe("fileStorage option", () => {
  type FileStorage = Parameters<typeof resolveFileStorageOption>[0];
  const resolve = (option: FileStorage, isProduction: boolean, envSource: Env, mounted?: string) =>
    resolveFileStorageOption(option, {
      isProduction,
      envSource,
      mountedFeatureNames: new Set(mounted === undefined ? [] : [mounted]),
    });
  const s3With = (...providers: NonNullable<FileStorage["providers"]>): FileStorage => ({
    provider: "s3-env",
    providers,
  });
  const named = (name: string) => ({ name, envPrefix: "REL_S3_", lazy: true });
  const remoteHttp = "http://s3.example.com";

  test('"auto" picks s3-env when the S3 env is complete', () => {
    const resolved = resolve({ provider: "auto" }, true, S3_ENV);
    expect(resolved.provider).toBe("s3-env");
    expect(namesOf(resolved.features)).toEqual(["file-provider-s3-env"]);
    expect(resolved.envDefaults).toEqual({ FILE_STORAGE_PROVIDER: "s3-env" });
  });

  test('"auto" outside production falls back to inmemory', () => {
    const resolved = resolve({ provider: "auto" }, false, {});
    expect(resolved.provider).toBe("inmemory");
    expect(namesOf(resolved.features)).toEqual(["file-provider-inmemory"]);
  });

  test.each<[string, FileStorage, Env, RegExp]>([
    [
      '"auto" without the full S3 env',
      { provider: "auto" },
      { S3_BUCKET: "b" },
      /S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY/,
    ],
    [
      "FILE_STORAGE_PROVIDER=inmemory",
      { provider: "s3-env" },
      { ...S3_ENV, FILE_STORAGE_PROVIDER: "inmemory" },
      /FILE_STORAGE_PROVIDER=inmemory/,
    ],
    ["an additional inmemory provider", s3With("inmemory"), S3_ENV, /inmemory/],
    [
      "a remote S3 endpoint over plain http",
      { provider: "s3-env" },
      { ...S3_ENV, S3_ENDPOINT: remoteHttp },
      /S3_ENDPOINT must use https/,
    ],
    [
      "a named provider endpoint over plain http",
      s3With(named("rel")),
      { ...S3_ENV, REL_S3_ENDPOINT: remoteHttp },
      /REL_S3_ENDPOINT must use https/,
    ],
    ["a named provider called s3-env", s3With(named("s3-env")), S3_ENV, /reserved/],
    ["a named provider called s3", s3With(named("s3")), S3_ENV, /reserved/],
    ["a named provider called inmemory", s3With(named("inmemory")), S3_ENV, /reserved/],
    [
      "a named provider listed twice",
      s3With(named("releases"), named("releases")),
      S3_ENV,
      /listed twice/,
    ],
  ])("production refuses %s", (_case, option, env, message) => {
    // The booted env decides, not the env of the test process.
    expect(process.env["NODE_ENV"]).not.toBe("production");
    expect(() => resolve(option, true, env)).toThrow(message);
  });

  test.each<[string, Env]>([
    ["a remote S3 endpoint over plain http", { S3_ENDPOINT: remoteHttp }],
    ["FILE_STORAGE_PROVIDER=inmemory", { FILE_STORAGE_PROVIDER: "inmemory" }],
  ])("outside production %s is accepted", (_case, env) => {
    expect(resolve({ provider: "s3-env" }, false, { ...S3_ENV, ...env }).provider).toBe("s3-env");
  });

  test.each<[string, FileStorage]>([
    ["the provider", { provider: "s3-env" }],
    ["an additional provider", { provider: "inmemory", providers: ["s3-env"] }],
  ])('"s3-env" as %s needs the S3 env', (_case, option) => {
    expect(() => resolve(option, false, {})).toThrow(/S3_BUCKET/);
  });

  test("an explicit FILE_STORAGE_PROVIDER wins over the default", () => {
    const env = { FILE_STORAGE_PROVIDER: "s3-env" };
    expect(resolve({ provider: "inmemory" }, false, env).envDefaults).toEqual({});
  });

  test("providers mounts more, already mounted ones are skipped", () => {
    const { features } = resolve(s3With("inmemory"), false, S3_ENV, "file-provider-inmemory");
    expect(namesOf(features)).toEqual(["file-provider-s3-env"]);
  });

  test("distinct named providers mount", () => {
    const { features } = resolve(s3With(named("releases"), named("archive")), true, S3_ENV);
    expect(namesOf(features)).toEqual([
      "file-provider-s3-env",
      "file-provider-s3-env-releases",
      "file-provider-s3-env-archive",
    ]);
  });
});

describe("billing option", () => {
  type Billing = Parameters<typeof resolveBillingOption>[0];
  const stripe = { priceToTier: { price_pro: "pro" } };
  const paddle = { priceToTier: { pri_pro: "pro" } };

  test.each<[string, Billing, string[]]>([
    ["stripe", { stripe, defaultTier: "free" }, ["subscription-stripe", "subscription-tier-sync"]],
    ["paddle", { paddle, defaultTier: "free" }, ["subscription-paddle", "subscription-tier-sync"]],
    [
      "stripe and paddle",
      { stripe, paddle, defaultTier: "free" },
      ["subscription-stripe", "subscription-paddle", "subscription-tier-sync"],
    ],
  ])("%s mounts its features on the one shared webhook route", (_case, billing, names) => {
    const { features, route } = resolveBillingOption(billing, {});
    expect(namesOf(features)).toEqual(names);
    expect(route.path).toBe(SUBSCRIPTION_WEBHOOK_PATH);
    expect(route.method).toBe("POST");
  });

  test.each<[string, Partial<NonNullable<Billing["stripe"]>>]>([
    ["clientConfig", { clientConfig: { host: "127.0.0.1", port: 4010, protocol: "http" } }],
    ["allowPromotionCodes", { allowPromotionCodes: true }],
    ["quantityPriceIds", { quantityPriceIds: ["price_seat"] }],
  ])("stripe.%s reaches the subscription-stripe feature factory", (_field, extra) => {
    const factory = spyOn(stripeFeatureModule, "createSubscriptionStripeFeature");
    try {
      resolveBillingOption({ stripe: { ...stripe, ...extra }, defaultTier: "free" }, {});
      expect(factory).toHaveBeenCalledTimes(1);
      expect(factory.mock.calls[0]?.[0]).toMatchObject(extra);
    } finally {
      factory.mockRestore();
    }
  });

  test.each<[string, Billing]>([
    ["stripe", { stripe, defaultTier: "free" }],
    ["paddle", { paddle, defaultTier: "free" }],
  ])("webhookPath moves the route for %s", (_case, billing) => {
    const webhookPath = "/api/billing/:providerName";
    expect(resolveBillingOption({ ...billing, webhookPath }, {}).route.path).toBe(webhookPath);
  });

  test("billing without any provider is refused", () => {
    expect(() => resolveBillingOption({ defaultTier: "free" }, {})).toThrow(/at least one/);
  });

  test("a webhookPath without :providerName is refused", () => {
    expect(() =>
      resolveBillingOption({ stripe, defaultTier: "free", webhookPath: "/api/billing/stripe" }, {}),
    ).toThrow(/:providerName/);
  });
});

describe("search option", () => {
  const resolveMeili = (env: Env) => resolveSearchOption({ provider: "meili-env" }, env);

  test("builds the Meilisearch adapter from MEILI_URL and MEILI_MASTER_KEY", async () => {
    expect(typeof (await resolveMeili(MEILI_ENV)).search).toBe("function");
  });

  test("names every missing env variable", async () => {
    await expect(resolveMeili({})).rejects.toThrow(/missing: MEILI_URL, MEILI_MASTER_KEY/);
    await expect(resolveMeili({ MEILI_URL: MEILI_ENV.MEILI_URL })).rejects.toThrow(
      /missing: MEILI_MASTER_KEY/,
    );
  });

  test("searchAdapterContext adds the adapter, and nothing without one", async () => {
    const adapter = await resolveMeili(MEILI_ENV);
    expect(searchAdapterContext(adapter, {}, "runProdApp")).toEqual({ searchAdapter: adapter });
    expect(searchAdapterContext(undefined, { searchAdapter: 1 }, "runProdApp")).toEqual({});
  });

  test("searchAdapterContext throws when extraContext also sets searchAdapter", async () => {
    const adapter = await resolveMeili(MEILI_ENV);
    expect(() => searchAdapterContext(adapter, { searchAdapter: adapter }, "runWorkerApp")).toThrow(
      /\[runWorkerApp\] the search option and extraContext.searchAdapter/,
    );
  });
});

describe("resolveBootOptionWiring", () => {
  const { lines } = captureConsoleForEachTest();
  const resolve = (options: Partial<BootOptionFields>, env: Env = {}) =>
    resolveBootOptionWiring({ features: [], ...options }, env);
  const mounted = (...names: string[]) => names.map((name) => defineFeature(name, () => {}));
  const removedOption = { effectiveFeatures: () => new Set<string>() };

  test.each<[string, Partial<BootOptionFields>, Env, RegExp]>([
    [
      "billing without tier-engine",
      {
        features: mounted("billing-foundation"),
        billing: { stripe: { priceToTier: {} }, defaultTier: "free" },
      },
      {},
      /tier-engine.*createTierEngineFeature/,
    ],
    ["mail without delivery", { mail: { transport: "inmemory" } }, {}, /delivery/],
    [
      "mail next to a mounted channel-email",
      { features: mounted("delivery", "channel-email"), mail: { transport: "inmemory" } },
      {},
      /mounts channel-email itself/,
    ],
    [
      "search meili-env without MEILI_URL",
      { search: { provider: "meili-env" } },
      { MEILI_MASTER_KEY: "test-key" },
      /search "meili-env" is missing: MEILI_URL/,
    ],
    [
      "fileStorage without file-foundation",
      { fileStorage: { provider: "inmemory" } },
      {},
      /file-foundation/,
    ],
    [
      "the removed effectiveFeatures option, instead of dropping the kill-switch",
      { features: [], ...removedOption },
      {},
      /featureToggles: true/,
    ],
    [
      "feature-toggles mounted without the featureToggles option",
      { features: mounted("feature-toggles") },
      {},
      /featureToggles.*is not set/,
    ],
    [
      "featureToggles next to a mounted feature-toggles",
      { features: mounted("feature-toggles"), featureToggles: true },
      {},
      /mounts feature-toggles itself/,
    ],
  ])("refuses %s", async (_case, options, env, message) => {
    await expect(resolve(options, env)).rejects.toThrow(message);
  });

  test("search meili-env puts the adapter into the wiring", async () => {
    const wiring = await resolve({ search: { provider: "meili-env" } }, MEILI_ENV);
    expect(wiring.searchAdapter).toBeDefined();
  });

  test("no option set yields an empty wiring", async () => {
    const wiring = await resolve({}, { NODE_ENV: "production" });
    expect(wiring.features).toEqual([]);
    expect(wiring.extraRoutes).toEqual([]);
    expect(wiring.envDefaults).toEqual({});
    expect(wiring.mailConfigured).toBe(false);
    expect(wiring.kms.kms).toBeUndefined();
  });

  test("demoMode adds the /demo-mode route", async () => {
    const wiring = await resolve({ demoMode: { readOnly: true } });
    expect(wiring.extraRoutes.map((route) => route.path)).toEqual(["/demo-mode"]);
  });

  test("the array seed form passes through as custom seeds", async () => {
    const seed = async (): Promise<void> => {};
    const wiring = await resolve({ seeds: [seed] });
    expect(wiring.customSeeds).toEqual([seed]);
    expect(wiring.shortcutSeeds).toEqual([]);
  });

  test("runSingleInstance:false with appOverrides warns to pass them to the worker", async () => {
    await resolve({ runSingleInstance: false, appOverrides: { "a:config:b": 1 } });
    expect(lines.warn.join("\n")).toContain("appOverrides");
  });

  describe("bootstrap admin", () => {
    const tenant = { id: "00000000-0000-4000-8000-000000000320", key: "app", name: "App" };
    const seeds = { bootstrapAdminFromEnv: { tenant } };
    const creatorEnv = { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "creator@example.com" };

    test("seeds one account and warns when no flow can set its password", async () => {
      const { shortcutSeeds } = await resolve({ seeds, auth: {} }, creatorEnv);
      expect(shortcutSeeds).toHaveLength(1);
      expect(lines.warn.join("\n")).toContain("KUMIKO_BOOTSTRAP_ADMIN_EMAIL");
    });

    test("stays quiet with passwordReset", async () => {
      const auth = { passwordReset: { appUrl: "https://a.b" } };
      await resolve({ seeds, auth }, creatorEnv);
      expect(lines.warn.join("\n")).not.toContain("KUMIKO_BOOTSTRAP_ADMIN_EMAIL");
    });

    test("seeds nothing and stays quiet without the env var", async () => {
      const { shortcutSeeds } = await resolve({ seeds, auth: {} });
      expect(shortcutSeeds).toHaveLength(0);
      expect(lines.warn.join("\n")).not.toContain("KUMIKO_BOOTSTRAP_ADMIN_EMAIL");
    });
  });
});
