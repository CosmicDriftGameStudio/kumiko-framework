import { describe, expect, test } from "bun:test";
import { DELIVERY_UNSUBSCRIBE_PATH } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { killedChannelsFromEnv, killSwitchOf } from "../delivery-kill-switch.ts";
import { resolveUnsubscribeWiring } from "../resolve-unsubscribe-wiring.ts";

describe("resolveUnsubscribeWiring", () => {
  const SECRET = "unsubscribe-wiring-test-secret-32-chars-min!";
  const mailBaseUrl = "https://a.example.eu";

  function resolve(overrides: Partial<Parameters<typeof resolveUnsubscribeWiring>[0]>) {
    const warnings: string[] = [];
    const wiring = resolveUnsubscribeWiring({
      unsubscribe: { secret: SECRET },
      publicOrigin: undefined,
      mailBaseUrl: undefined,
      envSource: {},
      warn: (message) => warnings.push(message),
      ...overrides,
    });
    return { ...wiring, warnings };
  }

  test("without the option nothing is wired and nothing is warned", () => {
    const { unsubscribeLinks, unsubscribeRoutes, warnings } = resolve({ unsubscribe: undefined });
    expect(unsubscribeLinks).toBeUndefined();
    expect(unsubscribeRoutes).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test("publicOrigin wins over mail.baseUrl and APP_BASE_URL, reduced to its origin", () => {
    const { unsubscribeLinks, unsubscribeRoutes } = resolve({
      publicOrigin: "https://app.example.eu/some/path",
      mailBaseUrl: "https://mail.example.eu",
      envSource: { APP_BASE_URL: "https://env.example.eu" },
    });
    expect(unsubscribeLinks).toEqual({ secret: SECRET, baseUrl: "https://app.example.eu" });
    expect(unsubscribeRoutes.map((route) => `${route.method} ${route.path}`)).toContain(
      `GET ${DELIVERY_UNSUBSCRIBE_PATH}`,
    );
  });

  test("a local dev URL from APP_BASE_URL is accepted", () => {
    const { unsubscribeLinks } = resolve({ envSource: { APP_BASE_URL: "http://localhost:3000" } });
    expect(unsubscribeLinks?.baseUrl).toBe("http://localhost:3000");
  });

  test("settingsUrl and tenantOrigin reach the links when set and are absent otherwise", () => {
    const settingsUrl = "https://app.example.eu/notification-settings";
    const tenantOrigin = async () => null;
    const withBoth = resolve({
      mailBaseUrl,
      unsubscribe: { secret: SECRET, settingsUrl, tenantOrigin },
    });
    expect(withBoth.unsubscribeLinks?.settingsUrl).toBe(settingsUrl);
    expect(withBoth.unsubscribeLinks?.tenantOrigin).toBe(tenantOrigin);
    const { unsubscribeLinks } = resolve({ mailBaseUrl });
    expect(unsubscribeLinks).toEqual({ secret: SECRET, baseUrl: mailBaseUrl });
  });

  test("without any public URL the routes mount, links are off and a warning names the env", () => {
    const { unsubscribeLinks, unsubscribeRoutes, warnings } = resolve({});
    expect(unsubscribeLinks).toBeUndefined();
    expect(unsubscribeRoutes.length).toBeGreaterThan(0);
    expect(warnings).toEqual([expect.stringContaining("APP_BASE_URL")]);
  });
});

describe("KUMIKO_DELIVERY_KILLED_CHANNELS", () => {
  const CHANNELS = ["email", "push", "inApp"];

  test("not set, empty and blank mean no emergency stop", () => {
    expect(killedChannelsFromEnv(undefined, CHANNELS)).toBeUndefined();
    expect(killedChannelsFromEnv("", CHANNELS)).toBeUndefined();
    expect(killedChannelsFromEnv("   ", CHANNELS)).toBeUndefined();
  });

  test.each<[string, string[]]>([
    ["email", ["email"]],
    [" email , push ", ["email", "push"]],
    ["*", CHANNELS],
  ])("%p stops exactly %p, for every tenant", async (raw, stopped) => {
    const killed = killedChannelsFromEnv(raw, CHANNELS) ?? [];
    expect(killed).toEqual(stopped);
    const isKilled = killSwitchOf(killed);
    const expected = CHANNELS.map((channel) => stopped.includes(channel));
    const answersFor = (tenant: number) =>
      Promise.all(CHANNELS.map((channel) => isKilled(testTenantId(tenant), channel)));
    expect(await answersFor(1)).toEqual(expected);
    expect(await answersFor(2)).toEqual(expected);
  });

  test.each([
    [
      "email, emial",
      /KUMIKO_DELIVERY_KILLED_CHANNELS names unknown delivery channel\(s\): emial\. Known channels: email, push, inApp/,
    ],
    ["*,email", /mixes "\*" with channel names/],
    [",", /names no channel/],
    [", ,", /names no channel/],
  ])("%p aborts instead of stopping the wrong channels", (raw, message) => {
    expect(() => killedChannelsFromEnv(raw, CHANNELS)).toThrow(message);
  });
});
