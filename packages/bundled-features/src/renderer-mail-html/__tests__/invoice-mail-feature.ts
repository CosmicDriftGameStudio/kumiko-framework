import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";

export const SEND = "invoice-mail:write:send";
export const INVOICE = "invoice-mail:notify:invoice";
export const INHERIT = "invoice-mail:notify:inherit";
export const SYSTEM_FILE = "invoice-mail:notify:system-file";
export const PLAIN = "invoice-mail:notify:plain";

export const LOGO_IMAGE = '<img data-resource="logo" alt="Logo">';
export const LOGO_BODY = `<p>Your invoice</p><p>${LOGO_IMAGE}</p>`;

export const customerOf = ({ tenantId }: SessionUser) => `customer@${tenantId}.test`;

export const invoiceFeature = defineFeature("invoice-mail", (r) => {
  r.requires({ features: ["delivery"] });
  for (const name of ["invoice", "inherit", "system-file", "plain"]) {
    const body = name === "plain" ? "<p>Plain</p>" : LOGO_BODY;
    const meta = { subject: name, category: "transactional" as const };
    r.notification({ name, variables: {}, localizedTemplate: () => ({ en: { body, meta } }) });
  }
  r.writeHandler({
    name: "send",
    schema: z.object({
      type: z.string(),
      fileRefId: z.string().optional(),
      immediate: z.boolean().optional(),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async ({ user, payload: { type, fileRefId, immediate } }, ctx) => {
      const attachments = [{ kind: "file", fileRefId, fileName: "rechnung.pdf" }];
      await ctx.notify?.(type, {
        route: { email: customerOf(user) },
        ...(immediate && { immediate }),
        data: fileRefId === undefined ? {} : { attachments },
      });
      return { isSuccess: true as const, data: {} };
    },
  });
});
