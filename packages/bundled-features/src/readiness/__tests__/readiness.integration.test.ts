// readiness:query:status through the dispatcher, with the real config cascade and secret lookup:
// it lists exactly the required gaps of the tenant and never reads a secret.

import { describe, expect, test } from "bun:test";
import {
  access,
  createTenantConfig,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf, storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { TENANT_SECRET_READ_EVENT } from "../../secrets/index.ts";
import { ReadinessQueries } from "../constants.ts";
import { readinessSuite } from "./readiness-test-stack.ts";

const API_URL = "readiness-probe:config:api-url";
const OPERATOR_ENDPOINT = "readiness-probe:config:operator-endpoint";
const AUTH_USER = "readiness-probe:config:auth-user";
const API_TOKEN = "readiness-probe:secret:probe-api-token";
const AUTH_PASSWORD = "readiness-probe:secret:probe-auth-password";
const PROVIDER = "probe-mail-foundation:config:provider";
const SMTP_HOST = "probe-smtp:config:host";
const SMTP_PASSWORD = "probe-smtp:secret:smtp-password";

const adminsMayWrite = { write: access.roles("TenantAdmin", "SystemAdmin") };
const requiredText = {
  required: true,
  default: "",
  read: access.roles("TenantAdmin", "SystemAdmin"),
  ...adminsMayWrite,
};
const secretOf = (name: string) => ({ name, label: { en: name }, scope: "tenant" }) as const;

const probeFeature = defineFeature("readiness-probe", (r) => {
  r.requires({ features: ["config", "secrets"] });
  r.config({
    keys: {
      apiUrl: createTenantConfig("text", requiredText),
      timeout: createTenantConfig("number", { default: 30, ...adminsMayWrite }),
      authUser: createTenantConfig("text", { default: "", ...adminsMayWrite }),
      // A TenantAdmin cannot read it, and the verdict must count it all the same.
      operatorEndpoint: createTenantConfig("text", {
        required: true,
        default: "",
        write: access.roles("SystemAdmin"),
        read: access.roles("SystemAdmin"),
      }),
    },
  });
  r.secret({ ...secretOf("probe.apiToken"), required: true });
  r.secret(secretOf("probe.optionalToken"));
  r.secret({ ...secretOf("probe.authPassword"), requiredWhenConfigSet: AUTH_USER });
});

// The required key and secret of the smtp provider count only while a tenant has selected it.
const mailFoundation = defineFeature("probe-mail-foundation", (r) => {
  r.requires({ features: ["config"] });
  r.extendsRegistrar("probeMailTransport", { onRegister: () => undefined });
  const { provider } = r.config({
    keys: { provider: createTenantConfig("text", { default: "", ...adminsMayWrite }) },
  });
  r.extensionSelector("probeMailTransport", provider);
});
const smtpProvider = defineFeature("probe-smtp", (r) => {
  r.requires({ features: ["config", "secrets"] });
  r.applyExtension({ name: "probeMailTransport", entity: "smtp" });
  r.config({ keys: { host: createTenantConfig("text", requiredText) } });
  r.secret({ ...secretOf("smtp.password"), required: true });
});
const inMemoryProvider = defineFeature("probe-inmemory", (r) => {
  r.applyExtension({ name: "probeMailTransport", entity: "inmemory" });
});

const { stack, setConfig, setSecret } = readinessSuite({
  features: [probeFeature, mailFoundation, smtpProvider, inMemoryProvider],
});

const statusFor = (user: SessionUser) => stack.http.queryOk(ReadinessQueries.status, {}, user);

/** The status answer that lists exactly these text keys and secrets as missing. */
const missing = (configKeys: readonly string[], secretKeys: readonly string[]) => ({
  missingConfig: configKeys.map((key) => ({ key, scope: "tenant", type: "text" })),
  missingSecrets: secretKeys.map((key) => ({ key })),
  ready: configKeys.length + secretKeys.length === 0,
});
const NOTHING_SET = missing([API_URL, OPERATOR_ENDPOINT], [API_TOKEN]);

async function setAllRequired(admin: SessionUser): Promise<void> {
  await setConfig(admin, API_URL, "https://api.example.test");
  await setSecret(admin, API_TOKEN, "token-xyz");
  const operator = { ...admin, roles: ["SystemAdmin"] };
  await setConfig(operator, OPERATOR_ENDPOINT, "https://op.example.test");
}

describe("readiness:query:status", () => {
  test("a fresh tenant misses every required key, also one its admin cannot read, but no optional one and none of an unselected provider", async () => {
    expect(await statusFor(userOfNewTenant())).toEqual(NOTHING_SET);
  });

  test("setting the required values makes the tenant ready, and only that tenant", async () => {
    const admin = userOfNewTenant();
    await setAllRequired(admin);

    expect(await statusFor(admin)).toEqual(missing([], []));
    expect(await statusFor(userOfNewTenant())).toEqual(NOTHING_SET);
  });

  test("a secret conditional on a config key is missing only once that key is set", async () => {
    const admin = userOfNewTenant();

    await setConfig(admin, AUTH_USER, "relay-user");
    expect(await statusFor(admin)).toEqual(
      missing([API_URL, OPERATOR_ENDPOINT], [API_TOKEN, AUTH_PASSWORD]),
    );

    await setSecret(admin, AUTH_PASSWORD, "pw");
    expect(await statusFor(admin)).toEqual(NOTHING_SET);
  });

  test("a member is denied", async () => {
    const response = await stack.http.query(
      ReadinessQueries.status,
      {},
      userOfNewTenant(["Member"]),
    );
    expect(await outcomeOf(response)).toBe("403 access_denied");
  });

  test("selecting a provider makes its required key and secret count", async () => {
    const admin = userOfNewTenant();
    await setAllRequired(admin);
    await setConfig(admin, PROVIDER, "smtp");

    expect(await statusFor(admin)).toEqual(missing([SMTP_HOST], [SMTP_PASSWORD]));
  });

  test("a tenant on the inmemory provider is ready although the smtp keys are unset", async () => {
    const admin = userOfNewTenant();
    await setAllRequired(admin);
    await setConfig(admin, PROVIDER, "inmemory");

    expect(await statusFor(admin)).toEqual(missing([], []));
  });

  test("config:query:readiness counts provider keys by the same rule", async () => {
    const admin = userOfNewTenant();
    const missingKeys = async () => {
      const { missing: keys } = await stack.http.queryOk<{ missing: { key: string }[] }>(
        "config:query:readiness",
        {},
        admin,
      );
      return keys.map(({ key }) => key);
    };

    expect(await missingKeys()).not.toContain(SMTP_HOST);
    await setConfig(admin, PROVIDER, "smtp");
    expect(await missingKeys()).toContain(SMTP_HOST);
  });

  test("the status looks a set secret up without writing a secret-read event", async () => {
    const admin = userOfNewTenant();
    await setSecret(admin, API_TOKEN, "token-606");
    const readEvents = () => storedEvents(stack.db, { type: TENANT_SECRET_READ_EVENT });
    const before = await readEvents();

    expect(await statusFor(admin)).toEqual(missing([API_URL, OPERATOR_ENDPOINT], []));

    expect(await readEvents()).toEqual(before);
  });
});
