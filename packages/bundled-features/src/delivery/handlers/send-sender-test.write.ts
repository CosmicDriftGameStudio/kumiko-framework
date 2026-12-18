import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { EMAIL_CHANNEL_NAME, SENDER_TEST_NOTIFICATION } from "../constants.ts";
import { readOwnMemberships } from "../member-settings-data.ts";
import { readOwnEmail } from "../own-address.ts";
import { SenderConfigKeys, savedReplyTo } from "../sender-settings.ts";
import { DeliveryErrors } from "../web/public-names.ts";

// Goes to the person who presses the button and to nobody else: the recipient is the caller's own
// user id, never a value from the request.
export const sendSenderTestWrite = defineWriteHandler({
  name: "sendSenderTest",
  schema: z.object({}),
  access: { roles: access.admin },
  rateLimit: { per: "user+handler", limit: 5, windowSeconds: 3600 },
  description:
    "Sends one test email to the signed-in admin's own address, with the sender name and reply address the tenant saved, so they can see what recipients will see; takes no input and never mails anyone else.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { id: userId, tenantId } = event.user;
    const ownAddress = await readOwnEmail(
      ctx.systemDb.acknowledgeCrossTenant(
        "reads the signed-in person's own address to check they have one before the sender test mail",
      ),
      userId,
      "delivery:sender-test",
    );
    if (ownAddress === undefined || ownAddress === "") {
      return unprocessable(
        DeliveryErrors.senderTestNoAddress,
        "delivery.errors.senderTestNoAddress",
      );
    }
    if (ctx.notify === undefined) {
      throw new InternalError({ message: "sender test: ctx.notify unavailable" });
    }
    const locale = resolveMailLocale(ctx.locale);
    const memberships = await readOwnMemberships(ctx.systemDb, userId);
    const workspace = memberships.find((entry) => entry.tenantId === tenantId)?.tenantName ?? "";
    const result = await ctx.notify(SENDER_TEST_NOTIFICATION, {
      to: userId,
      channels: [EMAIL_CHANNEL_NAME],
      data: {
        subject: mailT(locale, "mail.senderTest.subject"),
        intro: mailT(locale, "mail.senderTest.intro", { workspace }),
      },
      priority: "normal",
      immediate: true,
      locale,
    });
    // Blocked address, opt-out, kill switch or no mail channel log "skipped" or nothing: not a sent test.
    const wentOut =
      result.kind !== "dispatched" ||
      result.deliveries.some((d) => d.status === "sent" || d.status === "queued");
    if (!wentOut) {
      return unprocessable(DeliveryErrors.senderTestFailed, "delivery.errors.senderTestFailed");
    }
    // The page tells the person where the answer to the test mail must arrive.
    const replyTo = savedReplyTo(await ctx.config?.(SenderConfigKeys.replyTo)) ?? "";
    return { isSuccess: true, data: { kind: "sent" as const, replyTo } };
  },
});
