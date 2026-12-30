import {
  createScalewayMailFeedbackRoutes,
  type ScalewayMailFeedbackRouteOptions,
} from "@cosmicdrift/kumiko-bundled-features/mail-feedback-scaleway";
import {
  defineFeature,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const MAIL_TOPIC_ARN = "arn:scw:sns:fr-par:<project>:<topic>";

// #region mail-feedback
// Pass the result as `extraRoutes`. Tests override the trusted certificate, an app passes nothing.
export const mailFeedbackRoutes = (
  trust: Pick<ScalewayMailFeedbackRouteOptions, "trustedCaPems" | "fetchCertificate"> = {},
) => createScalewayMailFeedbackRoutes({ topicArns: [MAIL_TOPIC_ARN], ...trust });
// #endregion mail-feedback

const ORDER_SHIPPED = qn("shop", QnTypes.notify, "order-shipped");

export const shopFeature = defineFeature("shop", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.orders.label": { en: "Orders" },
      "delivery.category.orders.hint": { en: "Notices about your orders." },
    },
  });
  r.notification({
    name: "order-shipped",
    variables: { orderId: templateVariable.text({ required: true }) },
    template: { en: { body: '<p>Order <span data-variable="orderId"></span> is on its way.</p>' } },
    meta: { en: { subject: "Your order shipped" } },
    catalog: {
      kind: "notice",
      category: "orders",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.writeHandler({
    name: "order:ship",
    schema: z.object({ orderId: z.string().min(1), customerId: z.uuid() }),
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) throw new Error("order:ship needs the delivery feature");
      await ctx.notify(ORDER_SHIPPED, {
        to: event.payload.customerId,
        data: { orderId: event.payload.orderId },
      });
      return { isSuccess: true, data: { orderId: event.payload.orderId } };
    },
    access: { roles: ["Admin"] },
  });
});
