import {
  type ChannelWhatsappOptions,
  createChannelWhatsappFeature,
  createWhatsappClient,
  createWhatsappWebhookRoutes,
} from "@cosmicdrift/kumiko-bundled-features/channel-whatsapp";
import { requireSecretsContext } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// #region whatsapp-setup
// An app passes no options; the test passes a stand-in for Meta as `transport`.
export const createWhatsappSetup = (options: ChannelWhatsappOptions = {}) => ({
  feature: createChannelWhatsappFeature(options),
  extraRoutes: createWhatsappWebhookRoutes(),
  client: createWhatsappClient(options),
});
// #endregion whatsapp-setup

export const createReplyFeature = (client: ReturnType<typeof createWhatsappClient>) =>
  defineFeature("support", (r) => {
    r.requires({ features: ["channel-whatsapp"] });
    r.writeHandler({
      name: "reply",
      schema: z.object({ phoneNumberId: z.string(), to: z.string(), text: z.string() }),
      handler: async (event, ctx) => {
        const secrets = requireSecretsContext(
          { secrets: ctx.services.secrets, user: ctx.user },
          "support:write:reply",
        );
        const sent = await client.sendText(
          { tenantId: event.user.tenantId, secrets },
          event.payload,
        );
        return { isSuccess: true, data: sent };
      },
      access: { roles: ["TenantAdmin"] },
    });
  });
