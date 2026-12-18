import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { mergeSender, SenderConfigKeys, senderIssue, tenantSenderFor } from "../sender-settings.ts";
import type { ChannelContext } from "../types.ts";

describe("senderIssue", () => {
  test("empty is fine", () => {
    expect(senderIssue("senderName", "")).toBeNull();
    expect(senderIssue("replyTo", "  ")).toBeNull();
  });
  test("a plain name is fine", () => {
    expect(senderIssue("senderName", "Hausverwaltung Berger")).toBeNull();
  });
  test("a name with an @ or an address is rejected", () => {
    expect(senderIssue("senderName", "Berger @ Haus")).toBe("containsAddress");
    expect(senderIssue("senderName", "info@berger.example")).toBe("containsAddress");
  });
  test("a line break is rejected", () => {
    expect(senderIssue("senderName", "Berger\nBcc: x@y.example")).toBe("controlCharacter");
    expect(senderIssue("replyTo", "a@b.example\r\n")).toBe("controlCharacter");
  });
  test("too long and invalid reply addresses are rejected", () => {
    expect(senderIssue("senderName", "x".repeat(81))).toBe("tooLong");
    expect(senderIssue("replyTo", "not an address")).toBe("invalidAddress");
    expect(senderIssue("replyTo", "verwaltung@berger.example")).toBeNull();
  });
});

describe("mergeSender", () => {
  test("the mail wins over the Verwaltung, the Verwaltung over the app", () => {
    const tenant = { fromName: "Berger", replyTo: "v@berger.example" };
    expect(mergeSender({ fromName: "Mail" }, tenant)).toEqual({
      fromName: "Mail",
      replyTo: "v@berger.example",
    });
    expect(mergeSender({}, tenant)).toEqual(tenant);
    expect(mergeSender({}, {})).toEqual({});
  });
  test("config keys are the qualified kebab-case names", () => {
    expect(SenderConfigKeys.senderName).toBe("delivery:config:sender-name");
    expect(SenderConfigKeys.replyTo).toBe("delivery:config:reply-to");
  });
});

describe("tenantSenderFor", () => {
  const registry = createRegistry([
    defineFeature("sender-demo", (r) => {
      for (const [name, sender] of [
        ["operator-news", "platform"],
        ["own-news", undefined],
      ] as const) {
        r.notification({
          name,
          catalog: {
            kind: "notice",
            category: "operator-news",
            channels: { email: "on" },
            timeToLiveMinutes: 60,
            ...(sender !== undefined && { sender }),
          },
        });
      }
    }),
  ]);
  const saved: Record<string, string> = {
    [SenderConfigKeys.senderName]: "Hausverwaltung Berger",
    [SenderConfigKeys.replyTo]: "verwaltung@berger.example",
  };
  const ctx = {
    registry,
    tenantId: "00000000-0000-4000-8000-000000000071" as TenantId,
    config: async (key: string) => saved[key],
  } as unknown as ChannelContext; // @cast-boundary test-seam — the function reads only these three

  test("the mail of a Verwaltung carries its name and reply address", async () => {
    expect(await tenantSenderFor(ctx, "sender-demo:notify:own-news")).toEqual({
      fromName: "Hausverwaltung Berger",
      replyTo: "verwaltung@berger.example",
    });
  });
  test("a mail of the operator carries neither", async () => {
    expect(await tenantSenderFor(ctx, "sender-demo:notify:operator-news")).toEqual({});
  });
});
