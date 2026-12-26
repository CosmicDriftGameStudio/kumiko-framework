import {
  type EmailTransport,
  findEmailAppTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { decryptStoredUserEmail, unprocessable } from "../../shared/index.ts";
import { UserQueries } from "../../user/index.ts";
import { createTransportForTenantIfConfigured } from "../feature.ts";
import { MAIL_PROBE_KEYS } from "../i18n.ts";
import { sendTestMail, transportFailureKey } from "../probe.ts";

const triggeringUserSchema = z.object({
  email: z.string().optional(),
  isDeleted: z.boolean().nullish(),
});

// Same test as the system check, answered at once for the settings form. The only recipient is the
// caller's own address, resolved server-side, so the handler can never mail a third party.
export const sendTestMailWrite = defineWriteHandler({
  name: "send-test",
  schema: z.object({}),
  access: { roles: access.roles("TenantAdmin") },
  rateLimit: { per: "user+handler", limit: 10, windowSeconds: 3600 },
  description:
    "Sends a short test email to the calling user's own address through the tenant's mail provider, or through the app's sender when the tenant has none. There is no recipient input and it works on the stored settings. A failure answers with a plain-language reason and never with server responses or credentials.",
  handler: async (event, ctx) => {
    const failed = (key: string) => unprocessable("mail_test_failed", key);
    // Error messages can name hosts, users or the recipient, so only class and code are logged.
    const logFailure = (error: unknown) => {
      const code = error instanceof Error ? Reflect.get(error, "code") : undefined;
      ctx.obs.log?.warn("test mail failed", {
        tenantId: event.user.tenantId,
        errorClass: error instanceof Error ? error.name : typeof error,
        errorCode: typeof code === "string" ? code : undefined,
      });
    };

    const found = ctx.registry.features.has("user")
      ? await ctx.dispatch.query(UserQueries.me, {})
      : undefined;
    const row = triggeringUserSchema.safeParse(found);
    const address =
      row.success && row.data.email !== undefined && row.data.isDeleted !== true
        ? await decryptStoredUserEmail(row.data.email, "mail-foundation:send-test")
        : null;
    if (address === null) return failed(MAIL_PROBE_KEYS.testNoRecipient);

    let own: EmailTransport | null;
    try {
      own = await createTransportForTenantIfConfigured(
        {
          config: ctx.config,
          registry: ctx.registry,
          secrets: ctx.services.secrets,
          auditUserId: event.user.id,
        },
        event.user.tenantId,
        "mail-foundation:send-test",
      );
    } catch (error) {
      logFailure(error);
      return failed(transportFailureKey(error));
    }
    const transport = own ?? findEmailAppTransport(ctx.registry);
    if (transport === null) return failed(MAIL_PROBE_KEYS.notConfigured);
    try {
      await sendTestMail(transport, address, ctx.registry, ctx.locale);
    } catch (error) {
      logFailure(error);
      return failed(
        own === null ? MAIL_PROBE_KEYS.platformSendRejected : MAIL_PROBE_KEYS.sendRejected,
      );
    }
    return { isSuccess: true as const, data: { to: address } };
  },
});

export const SEND_TEST_ACTION = {
  id: "send-test",
  handler: "mail-foundation:write:send-test",
  label: "mail-foundation.test.label",
  description: "mail-foundation.test.description",
  buttonLabel: "mail-foundation.test.button",
  afterField: "provider",
  requiresFeature: "user",
  successMessageWithValue: { resultField: "to", message: "mail-foundation.test.sent" },
} as const;
