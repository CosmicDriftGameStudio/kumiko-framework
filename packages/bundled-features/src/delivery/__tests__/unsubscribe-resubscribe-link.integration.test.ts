import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { DELIVERY_RESUBSCRIBE_PATH, DELIVERY_UNSUBSCRIBE_PATH } from "../constants.ts";
import { notificationAddressOptOutsTable } from "../tables.ts";
import { signAddressUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { deliverySuite, UNSUBSCRIBE_SECRET } from "./delivery-stage.ts";

const { stack } = deliverySuite({
  delivery: { unsubscribePage: { resubscribePath: "/subscribe" } },
  service: () => ({
    unsubscribeLinks: { secret: UNSUBSCRIBE_SECRET, baseUrl: "https://app.test" },
  }),
});

describe("unsubscribing where the app deletes the recipient", () => {
  test("subscribing again lifts the block and forwards to the app's page", async () => {
    const { tenantId } = userOfNewTenant([]);
    const optOuts = () => selectMany(stack.db, notificationAddressOptOutsTable, { tenantId });
    const token = await signAddressUnsubscribeToken(
      {
        tenantId,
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
    expect(html).toContain(">Subscribe again</button>");
    expect(html).not.toContain("Undo");
    expect(await optOuts()).toHaveLength(1);

    const again = await stack.app.request(DELIVERY_RESUBSCRIBE_PATH, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: /name="token" value="([^"]+)"/.exec(html)?.[1] ?? "",
      }).toString(),
    });
    expect(again.status).toBe(303);
    expect(again.headers.get("location")).toBe("/subscribe");
    expect(await optOuts()).toHaveLength(0);
  });
});
