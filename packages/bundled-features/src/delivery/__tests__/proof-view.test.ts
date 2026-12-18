import { describe, expect, test } from "bun:test";
import { proofPlainText, proofStages } from "../proof-view.ts";

describe("proofStages", () => {
  test("a waiting mail claims nothing beyond waiting", () => {
    const stages = proofStages({ status: "queued", error: null, confirmed: null });
    expect(stages.sent).toEqual({ key: "delivery.proof.sent.waiting" });
    expect(stages.accepted).toEqual({ key: "delivery.proof.unknown" });
    expect(stages.bounced).toEqual({ key: "delivery.proof.bounced.notSent" });
    expect(stages.cameBack).toBe(false);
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
      key: "delivery.proof.yes",
    });
  });
});

describe("proofPlainText", () => {
  test("takes the text part as it is", () => {
    expect(proofPlainText({ subject: "s", html: "<p>x</p>", text: "Hallo" })).toBe("Hallo");
  });

  test("turns html into text and drops the address behind a link", () => {
    const text = proofPlainText({
      subject: "s",
      html: '<p>Bitte <a href="https://example.com/pay?t=1">hier zahlen</a>.</p>',
    });
    expect(text).toContain("hier zahlen");
    expect(text).not.toContain("example.com");
  });
});
