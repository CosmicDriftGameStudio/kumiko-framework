import {
  LETTER_FORM_REQUIREMENTS,
  LetterAddressSchema,
  selectLetterProviderOrFailure,
  sendLetter,
} from "@cosmicdrift/kumiko-bundled-features/letter-foundation";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const SendStatementLetterSchema = z.object({
  statementId: z.string().min(1),
  recipientId: z.string().min(1),
  fileRefId: z.uuid(),
  recipient: LetterAddressSchema,
  formRequirement: z.enum(LETTER_FORM_REQUIREMENTS),
  formRiskAcknowledged: z.boolean().optional(),
});

export function createStatementsFeature(): FeatureDefinition {
  return defineFeature("statements", (r) => {
    r.describe("Sample app feature: sends a statement PDF as a letter through letter-foundation.");
    r.requires({ features: ["letter-foundation"] });

    r.writeHandler({
      name: "letter-options",
      schema: z.object({}),
      access: { roles: ["TenantAdmin"] },
      handler: async (_event, ctx) => {
        // #region capabilities
        const selected = await selectLetterProviderOrFailure(ctx);
        if (!selected.isSuccess) return selected;
        const { capabilities } = selected.data.plugin;
        // capabilities.shippingModes, capabilities.envelopes, capabilities.maxSheets
        // #endregion capabilities
        return { isSuccess: true, data: capabilities };
      },
    });

    r.writeHandler({
      name: "send-statement-letter",
      schema: SendStatementLetterSchema,
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        const {
          statementId,
          recipientId,
          fileRefId,
          recipient,
          formRequirement,
          formRiskAcknowledged,
        } = event.payload;
        return sendLetter(ctx, {
          fileRefIds: [fileRefId],
          expectedRecipient: recipient,
          shippingMode: "standard",
          color: false,
          duplex: true,
          formRequirement,
          ...(formRiskAcknowledged !== undefined && { formRiskAcknowledged }),
          // The same statement to the same recipient must never produce a second letter, however
          // often the caller retries. The key holds ids only: it is stored unencrypted, so no address.
          idempotencyKey: `statement:${statementId}:${recipientId}`,
          source: { entityType: "statement", entityId: statementId },
        });
      },
    });
  });
}
