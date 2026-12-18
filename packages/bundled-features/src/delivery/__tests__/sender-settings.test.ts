import { describe, expect, test } from "bun:test";
import { mergeSender, SenderConfigKeys, senderIssue } from "../sender-settings.ts";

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
