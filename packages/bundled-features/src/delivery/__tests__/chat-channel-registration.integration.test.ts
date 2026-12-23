// What a mounted chat channel brings along: its secret keys with the check of their values, and
// that it takes messages by route only, never for a user.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createChannelDiscordFeature, DISCORD_SECRET_KEYS } from "../../channel-discord/index.ts";
import { createChannelSlackFeature, SLACK_SECRET_KEYS } from "../../channel-slack/index.ts";
import { createChannelTeamsFeature, TEAMS_SECRET_KEYS } from "../../channel-teams/index.ts";
import {
  createChannelTelegramFeature,
  TELEGRAM_SECRET_KEYS,
} from "../../channel-telegram/index.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { isDeliveryChannelPlugin } from "../types.ts";
import { type ChatHarness, setupChatHarness, tenantAdmin } from "./chat-channel-harness.ts";

let harness: ChatHarness;
beforeAll(async () => {
  harness = await setupChatHarness(
    createChannelSlackFeature(),
    createChannelDiscordFeature(),
    createChannelTeamsFeature(),
    createChannelTelegramFeature(),
  );
});
afterAll(() => harness.cleanup());

test.each([
  ["slack", SLACK_SECRET_KEYS],
  ["discord", DISCORD_SECRET_KEYS],
  ["teams", TEAMS_SECRET_KEYS],
])("%s registers its webhooks under the exported key", (_name, keys) => {
  const namespace = harness.stack.registry.findSecretNamespace(keys.webhookKeyFor("ops"));
  expect(namespace?.qualifiedPrefix).toBe(keys.webhookPrefix);
  expect(keys.webhookKeyFor("ops")).toBe(`${namespace?.qualifiedPrefix}ops`);
});

test("telegram registers its bot token under the exported key, and nothing under others", () => {
  const { registry } = harness.stack;
  expect(registry.getSecretKey(TELEGRAM_SECRET_KEYS.botToken)).toMatchObject({
    qualifiedName: TELEGRAM_SECRET_KEYS.botToken,
  });
  expect(registry.getSecretKey(`${TELEGRAM_SECRET_KEYS.botToken}-other`)).toBeUndefined();
});

test.each<[string, string, string[], string]>([
  [
    "slack: only its own host",
    SLACK_SECRET_KEYS.webhookKeyFor("ops"),
    ["https://example.com/x", "https://hooks.slack.com@evil.com/services/T/B/x"],
    "https://hooks.slack.com/services/T/B/x",
  ],
  [
    "discord: only a path below /api/webhooks/",
    DISCORD_SECRET_KEYS.webhookKeyFor("ops"),
    ["https://discord.com/channels/1/2"],
    "https://discord.com/api/webhooks/1/abc",
  ],
  [
    "teams: only a tenant subdomain",
    TEAMS_SECRET_KEYS.webhookKeyFor("ops"),
    ["https://hooks.slack.com/services/T/B/x"],
    "https://acme.webhook.office.com/webhookb2/x",
  ],
  [
    "telegram: only <id>:<secret>",
    TELEGRAM_SECRET_KEYS.botToken,
    ["just-a-long-looking-token-without-colon"],
    "123456:ABCdef_ghi-JKLmno",
  ],
])("%s can be stored, a refused value is not repeated", async (_name, key, refused, accepted) => {
  const store = async (value: string) => {
    const response = await harness.stack.http.write(
      "secrets:write:set",
      { key, value },
      tenantAdmin,
    );
    return { status: response.status, body: await response.text() };
  };
  for (const value of refused) {
    const { status, body } = await store(value);
    expect(status).toBe(400);
    expect(body).toContain("secrets.errors.invalidValue");
    expect(body).toContain('"path":"value"');
    expect(body).not.toContain(value);
  }
  expect((await store(accepted)).status).toBe(200);
});

test("a message to a user leaves no row on route-only channels, a routed one does", async () => {
  expect(isDeliveryChannelPlugin({ mode: "queued", send: async () => ({ status: "sent" }) })).toBe(
    true,
  );
  const { db, registry } = harness.stack;
  const { notify } = createDeliveryService({ db, registry, channels: collectChannels(registry) });
  const notificationType = "app:notify:route-only-skip";
  const message = { to: "42", data: { title: "hello" } };
  await notify(notificationType, message, tenantAdmin, tenantAdmin.tenantId);
  expect(await selectMany(db, deliveryAttemptsTable, { notificationType })).toEqual([]);

  expect(await harness.send("slack", "nowhere", { title: "hello" })).toMatchObject({
    status: "failed",
  });
});
