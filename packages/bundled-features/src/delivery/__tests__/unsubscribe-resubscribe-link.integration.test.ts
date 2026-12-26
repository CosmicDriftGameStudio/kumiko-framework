import { describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { DELIVERY_UNSUBSCRIBE_PATH } from "../constants.ts";
import { signAddressUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { deliverySuite, UNSUBSCRIBE_SECRET } from "./delivery-stage.ts";

const { stack } = deliverySuite({
  delivery: { unsubscribePage: { resubscribePath: "/subscribe" } },
  service: () => ({
    unsubscribeLinks: { secret: UNSUBSCRIBE_SECRET, baseUrl: "https://app.test" },
  }),
});

describe("unsubscribing where the app deletes the recipient", () => {
  test("offers to subscribe again instead of an undo that restores nothing", async () => {
    const token = await signAddressUnsubscribeToken(
      {
        tenantId: userOfNewTenant([]).tenantId,
        notificationType: "app:notify:news",
        channel: "email",
        address: "reader@external.test",
      },
      UNSUBSCRIBE_SECRET,
    );
    const done = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    expect(done.status).toBe(200);
    const html = await done.text();
    expect(html).toContain('href="/subscribe">Subscribe again</a>');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Undo");
  });
});
