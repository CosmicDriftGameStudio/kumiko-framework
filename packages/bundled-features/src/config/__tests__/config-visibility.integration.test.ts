import { beforeAll, describe, expect, test } from "bun:test";
import {
  access,
  createSystemConfig,
  createTenantConfig,
  defineFeature,
  type SessionUser,
  selectablePluginIds,
} from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { ConfigHandlers, ConfigQueries } from "../web/constants.ts";
import { configStackForSuite, MASK, newAdmin, newSystemAdmin, rungsOf } from "./config-stage.ts";

const INTERNAL_HOST = "smtp.internal.example.com";
const INTERNAL_URL = "https://internal.example.com";
const platformOwned = { write: access.systemAdmin, read: access.admin };
const hidden = { ...platformOwned, inheritedToTenant: false };

const platform = defineFeature("platform", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      smtpHost: createSystemConfig("text", hidden),
      smtpPass: createSystemConfig("text", { ...hidden, encrypted: true }),
      apiBase: createTenantConfig("text", { ...hidden, env: "PLATFORM_API_BASE" }),
      listHits: createSystemConfig("number", { ...platformOwned, default: 10 }),
      listCap: createSystemConfig("number", { ...platformOwned, default: 5 }),
      pageSize: createTenantConfig("number", {
        env: "PLATFORM_PAGE_SIZE",
        default: 10,
        read: access.admin,
        write: access.admin,
      }),
      planName: createTenantConfig("text", platformOwned),
    },
  });
});

const SMTP_HOST = "platform:config:smtp-host";
const SMTP_PASS = "platform:config:smtp-pass";
const API_BASE = "platform:config:api-base";
const LIST_HITS = "platform:config:list-hits";
const LIST_CAP = "platform:config:list-cap";
const PAGE_SIZE = "platform:config:page-size";
const PLAN_NAME = "platform:config:plan-name";

const tenantAdmins = access.roles("TenantAdmin");
const bothAdmins = access.roles("TenantAdmin", "SystemAdmin");

/** A foundation whose tenant picks one of the plugins mounted on its extension. */
function selectorOf(
  extension: string,
  plugins: string[],
  keyOptions: Partial<Parameters<typeof createTenantConfig>[1]>,
) {
  const name = extension.toLowerCase();
  const foundation = defineFeature(name, (r) => {
    r.requires({ features: ["config"] });
    r.extendsRegistrar(extension, { onRegister: () => undefined });
    const { provider } = r.config({
      keys: { provider: createTenantConfig("text", { default: "", ...keyOptions }) },
    });
    r.extensionSelector(extension, provider);
  });
  const mounted = plugins.map((entity) =>
    defineFeature(`${name}-${entity}`, (r) => r.applyExtension({ name: extension, entity })),
  );
  return [foundation, ...mounted];
}

const MAIL_PROVIDER = "mail:config:provider";
const CHAT_PROVIDER = "chat:config:provider";
const VAULT_PROVIDER = "vault:config:provider";

const { stack, set, values, cascades } = configStackForSuite(
  [
    platform,
    ...selectorOf("mail", ["x", "y"], { write: tenantAdmins, read: tenantAdmins }),
    ...selectorOf("chat", ["open"], { write: tenantAdmins, read: access.all }),
    ...selectorOf("vault", ["smtp"], {
      inheritedToTenant: false,
      write: bothAdmins,
      read: bothAdmins,
    }),
  ],
  { env: { PLATFORM_PAGE_SIZE: "25", PLATFORM_API_BASE: INTERNAL_URL } },
);

const operator = newSystemAdmin();
const admin = colleagueOf(operator, ["Admin"]);

beforeAll(async () => {
  await set(operator, SMTP_HOST, INTERNAL_HOST, "system");
  await set(operator, SMTP_PASS, "s3cr3t-password", "system");
  await set(operator, LIST_CAP, 42, "system");
  await set(operator, PLAN_NAME, "platform-default", "system");
  await set(operator, PLAN_NAME, "own-tenant-value", "tenant");
});

const rungsFor = async (user: SessionUser, key: string, scope?: "system") =>
  rungsOf((await cascades(user, { keys: [key], scope }))[key]);
const shownTo = async (user: SessionUser, key: string, scope?: "system") =>
  (await values(user, { scope }))[key];

const NOTHING_IN_SYSTEM_KEY = "system-row, app-override, computed, missing";
const NOTHING_IN_TENANT_KEY = `tenant-row, ${NOTHING_IN_SYSTEM_KEY}`;

// A tenant admin may read these keys but must not learn the platform value, nor that one is set.
describe("a platform value with inheritedToTenant: false", () => {
  test.each([
    [
      "the system row",
      SMTP_HOST,
      `*system-row=${INTERNAL_HOST}, app-override, computed, missing`,
      NOTHING_IN_SYSTEM_KEY,
    ],
    [
      "the encrypted system row",
      SMTP_PASS,
      `*system-row=${MASK}, app-override, computed, missing`,
      NOTHING_IN_SYSTEM_KEY,
    ],
    [
      "the environment override",
      API_BASE,
      `tenant-row, system-row, *app-override=${INTERNAL_URL}, computed, missing`,
      NOTHING_IN_TENANT_KEY,
    ],
  ])("cascade shows %s to the SystemAdmin only", async (_what, key, toOperator, toAdmin) => {
    expect(await rungsFor(operator, key)).toBe(toOperator);
    expect(await rungsFor(admin, key)).toBe(toAdmin);
    const shown = (await cascades(admin, { keys: [key] }))[key];
    expect(shown).toMatchObject({ source: "missing" });
    expect(shown).not.toHaveProperty("value");
  });

  test("values shows it to the SystemAdmin only", async () => {
    expect((await shownTo(operator, SMTP_HOST))?.value).toBe(INTERNAL_HOST);
    expect(await shownTo(admin, SMTP_HOST)).toEqual({ scope: "system", source: "missing" });
    expect(await shownTo(admin, API_BASE)).toEqual({ scope: "tenant", source: "missing" });
  });

  test.each([SMTP_HOST, SMTP_PASS])("stays hidden on a system-scope read: %s", async (key) => {
    expect(await rungsFor(admin, key, "system")).toBe(NOTHING_IN_SYSTEM_KEY);
    expect(await shownTo(admin, key, "system")).toEqual({ scope: "system", source: "missing" });
  });
});

describe("an inherited platform value", () => {
  test.each([
    ["the default", LIST_HITS, "system-row, app-override, computed, *default=10"],
    ["the system row", LIST_CAP, "*system-row=42, app-override, computed, default=5"],
  ])("reaches a tenant admin: %s", async (_what, key, rungs) => {
    expect(await rungsFor(admin, key)).toBe(rungs);
  });

  test("comes from the environment until the tenant sets its own", async () => {
    const tenantAdmin = newAdmin();
    const inherited = { value: 25, scope: "tenant", source: "app-override" };
    expect(await shownTo(tenantAdmin, PAGE_SIZE)).toEqual(inherited);

    await set(tenantAdmin, PAGE_SIZE, 50, "tenant");
    const own = { value: 50, scope: "tenant", source: "tenant-row" };
    expect(await shownTo(tenantAdmin, PAGE_SIZE)).toEqual(own);
  });
});

describe("a read with scope system", () => {
  const ownValue = { value: "own-tenant-value", scope: "tenant", source: "tenant-row" };

  test("shows a SystemAdmin the system value although their tenant has its own", async () => {
    const platformValue = { value: "platform-default", scope: "tenant", source: "system-row" };
    expect(await shownTo(operator, PLAN_NAME, "system")).toEqual(platformValue);
  });

  test("is not the default: the own tenant row wins without a scope", async () => {
    expect(await shownTo(operator, PLAN_NAME)).toEqual(ownValue);
  });

  test("changes nothing for a tenant admin", async () => {
    expect(await shownTo(admin, PLAN_NAME, "system")).toEqual(ownValue);
    const request = { keys: [PLAN_NAME] };
    const scoped = await cascades(admin, { ...request, scope: "system" });
    expect(scoped).toEqual(await cascades(admin, request));
  });
});

describe("the plugin a tenant selects for an extension", () => {
  const selectionOf = (user: SessionUser) =>
    stack.http.queryOk<Record<string, string>>(ConfigQueries.selectedExtensions, {}, user);

  test("is one of the plugins the registry lists", () => {
    expect(selectablePluginIds(stack.registry, "mail")).toEqual(["x", "y"]);
  });

  test("is refused when no such plugin is mounted", async () => {
    const payload = { key: MAIL_PROVIDER, value: "nope" };
    expect(await stack.http.writeErr(ConfigHandlers.set, payload, userOfNewTenant())).toMatchObject(
      {
        httpStatus: 422,
        code: "unprocessable",
        i18nKey: "config.errors.unknownExtensionPlugin",
      },
    );
  });

  test("may be cleared with the empty string", async () => {
    const tenantAdmin = userOfNewTenant();
    expect(await set(tenantAdmin, MAIL_PROVIDER, "x")).toMatchObject({ value: "x" });
    expect(await set(tenantAdmin, MAIL_PROVIDER, "")).toMatchObject({ value: "" });
  });

  test("is shown to its own tenant only", async () => {
    const [one, other] = [userOfNewTenant(), userOfNewTenant()];
    await set(one, MAIL_PROVIDER, "x");
    expect([await selectionOf(one), await selectionOf(other)]).toEqual([{ mail: "x" }, {}]);

    await set(other, MAIL_PROVIDER, "y");
    expect([await selectionOf(one), await selectionOf(other)]).toEqual([
      { mail: "x" },
      { mail: "y" },
    ]);
  });

  test("is left out for users who may not read the key", async () => {
    const tenantAdmin = userOfNewTenant();
    await set(tenantAdmin, MAIL_PROVIDER, "x");
    await set(tenantAdmin, CHAT_PROVIDER, "open");
    expect(await selectionOf(tenantAdmin)).toEqual({ mail: "x", chat: "open" });
    expect(await selectionOf(colleagueOf(tenantAdmin, ["User"]))).toEqual({ chat: "open" });
  });

  test("hides a platform selection with inheritedToTenant: false from tenants", async () => {
    await set(operator, VAULT_PROVIDER, "smtp", "system");
    expect(await selectionOf(userOfNewTenant())).toEqual({});
    expect(await selectionOf(operator)).toMatchObject({ vault: "smtp" });
  });

  test("cannot be asked for another tenant", async () => {
    const { tenantId } = userOfNewTenant();
    const payload = { tenantId };
    const error = await stack.http.queryErr(
      ConfigQueries.selectedExtensions,
      payload,
      userOfNewTenant(),
    );
    expect(error.httpStatus).toBe(400);
  });
});
