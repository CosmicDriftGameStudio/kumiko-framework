import { describe, expect, test } from "bun:test";
import { proofPlainText, proofStages } from "../proof-view.ts";

describe("proofStages", () => {
  test("a waiting mail claims nothing beyond waiting", () => {
    const stages = proofStages({ status: "queued", error: null, confirmed: null });
    expect(stages.sent).toEqual({ key: "delivery.proof.sent.waiting" });
    expect(stages.accepted).toEqual({ key: "delivery.proof.unknown" });
    expect(stages.wasSent).toBe(false);
    expect(stages.neverLeft).toBe(false);
    expect(stages.cameBack).toBe(false);
  });

  test("a blocked address gets its own sentence and the later stages stay out", () => {
    const stages = proofStages({ status: "skipped", error: "address_blocked", confirmed: null });
    expect(stages.sent).toEqual({ key: "delivery.proof.sent.skipped.address_blocked" });
    expect(stages.wasSent).toBe(false);
    expect(stages.neverLeft).toBe(true);
    expect(stages.nextStep).toEqual({ key: "delivery.proof.next.blocked" });
    const limit = proofStages({
      status: "skipped",
      error: "blocked_address_daily_limit",
      confirmed: null,
    });
    expect(limit.sent).toEqual({ key: "delivery.proof.sent.skipped.blocked_address_daily_limit" });
    const held = proofStages({ status: "skipped", error: "held", confirmed: null });
    expect(held.sent.key).toBe("delivery.proof.sent.skipped");
    expect(held.nextStep).toBeNull();
  });

  test("a failed send names the reason and did not come back", () => {
    const stages = proofStages({ status: "failed", error: "send_failed", confirmed: null });
    expect(stages.sent).toEqual({
      key: "delivery.proof.sent.failed",
      keyParams: { reason: "delivery.error.send_failed" },
    });
    expect(stages.cameBack).toBe(false);
  });

  test("a bounce counts as sent and came back; only a confirmation counts as accepted", () => {
    const stages = proofStages({ status: "failed", error: "mailbox_full", confirmed: null });
    expect(stages.sent).toEqual({ key: "delivery.proof.sent.yes" });
    expect(stages.cameBack).toBe(true);
    expect(stages.accepted).toEqual({ key: "delivery.proof.unknown" });
    expect(proofStages({ status: "sent", error: null, confirmed: true }).accepted).toEqual({
      key: "delivery.proof.accepted.yes",
    });
  });
});

describe("proofPlainText", () => {
  test("takes the html before the text part, so the mail's uppercased text part does not show", () => {
    const content = {
      subject: "s",
      address: "a@example.com",
      html: "<h1>Erinnerung</h1><p>Hallo</p>",
      text: "ERINNERUNG\n\nHALLO",
    };
    expect(proofPlainText(content)).toBe("Erinnerung\n\nHallo");
  });

  test("falls back to the text part without html", () => {
    expect(proofPlainText({ subject: "s", address: "a@example.com", text: "Hallo" })).toBe("Hallo");
  });

  test("never shows more than one blank line in a row", () => {
    const text = proofPlainText({
      subject: "s",
      address: "a@example.com",
      html: "<p>Eins</p><br><br><br><p>Zwei</p>",
    });
    expect(text).not.toMatch(/\n{3,}/);
  });

  test("turns html into text and drops the address behind a link", () => {
    const text = proofPlainText({
      subject: "s",
      address: "a@example.com",
      html: '<p>Bitte <a href="https://example.com/pay?t=1">hier zahlen</a>.</p>',
    });
    expect(text).toContain("hier zahlen");
    expect(text).not.toContain("example.com");
  });
});
