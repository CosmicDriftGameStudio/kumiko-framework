import { describe, expect, test } from "bun:test";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { readWhatsappMessagePii, readWhatsappStatusPii, readWhatsappThrottledPii } from "../pii.ts";

// Payloads as stored before the business-scoped user id fields existed.
describe("reading whatsapp events stored in the earlier form", () => {
  const tenantId = testTenantId(1);

  test("the missing fields read as null", async () => {
    const message = await readWhatsappMessagePii(tenantId, {
      from: "4915112345678",
      text: "hello",
      buttonPayload: null,
    });
    expect(message).toEqual({
      from: "4915112345678",
      fromUserId: null,
      sharedPhone: null,
      text: "hello",
      buttonPayload: null,
    });
    const status = await readWhatsappStatusPii(tenantId, { recipient: "4915112345678" });
    expect(status).toEqual({ recipient: "4915112345678", recipientUserId: null });
    const throttled = await readWhatsappThrottledPii(tenantId, { from: "4915112345678" });
    expect(throttled).toEqual({ from: "4915112345678", fromUserId: null });
  });
});
