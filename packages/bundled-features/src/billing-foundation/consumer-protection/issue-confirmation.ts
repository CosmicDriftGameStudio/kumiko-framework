// § 312f contract confirmation: one mail per recorded consent, sent by the
// system-only issue-contract-confirmation handler that the event-triggered
// jobs (register-consent.ts) call.

import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { decryptStoredUserEmail } from "../../shared/index.ts";
import { requireTemplateResolver, TEXT_BLOCK_KIND } from "../../template-resolver/index.ts";
import { UserQueries } from "../../user/index.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  type CheckoutConsentRecordedPayload,
  CONTRACT_CONFIRMATION_ISSUED_EVENT_QN,
  type ContractConfirmationIssuedPayload,
  checkoutConsentRecordedPayloadSchema,
  contractConfirmationIssuedPayloadSchema,
  PAYMENT_AGGREGATE_TYPE,
  SUBSCRIPTION_AGGREGATE_TYPE,
} from "../events.ts";
import type { ConsumerProtectionOptions, ResolvedBillingFoundationOptions } from "../types.ts";
import { CONTRACT_CONFIRMATION_NOTIFICATION_TYPE } from "../web/constants.ts";
import { contractConfirmationVariables } from "./confirmation-mail.ts";
import {
  documentsAcknowledgementTextFor,
  recordedConsentCheckboxTexts,
  resolveConsentLocale,
} from "./consent-text.ts";

export const issueContractConfirmationSchema = z
  .object({
    consentId: z.string().min(1).max(100),
    sourceAggregateId: z.uuid(),
    // Only set when the triggering subscription event carries it.
    currentPeriodEndIso: z.string().min(1).optional(),
  })
  .strict();

export type IssueContractConfirmationResult =
  | { readonly issued: true }
  | {
      readonly issued: false;
      readonly reason: "consent_not_found" | "already_issued" | "recipient_not_found";
    };

const recipientRowSchema = z.object({
  email: z.string().min(1),
  isDeleted: z.boolean().optional(),
  timezone: z.string().nullish(),
});

// createI18n returns the key itself for an unknown key.
export function translatedOrUndefined(translation: string, key: string): string | undefined {
  return translation === key ? undefined : translation;
}

function vatNoteFor(
  consumerProtection: ConsumerProtectionOptions,
  providerName: string | undefined,
): Readonly<Record<string, string>> {
  const providerNote =
    providerName === undefined
      ? undefined
      : consumerProtection.providerTexts?.[providerName]?.vatNote;
  return providerNote ?? consumerProtection.vatNote;
}

function pickTimeZone(userZone: string | null | undefined, tenantZone: string): string {
  if (userZone && isValidIanaTimeZone(userZone)) return userZone;
  return isValidIanaTimeZone(tenantZone) ? tenantZone : "UTC";
}

export function createIssueContractConfirmationHandler(
  options: ResolvedBillingFoundationOptions,
  consumerProtection: ConsumerProtectionOptions,
) {
  return defineWriteHandler({
    name: "issue-contract-confirmation",
    agent: { expose: false },
    schema: issueContractConfirmationSchema,
    access: { roles: access.system },
    escapeHatch: {
      reason:
        "reads the consenting buyer's email via UserQueries.findForAuth as a tenant system user; the mail goes only to the user recorded in the consent event",
      grants: ["systemIdentity"],
    },
    // kumiko-lint-ignore complexity-budget one linear pass: stream lookup, consent match, idempotency check, recipient lookup, mail, marker append
    handler: async (event, ctx): Promise<WriteResult<IssueContractConfirmationResult>> => {
      const payload = event.payload;
      const tenantId = event.user.tenantId;

      // The stream is derived from the caller's tenant: no read of another
      // tenant's stream and no arbitrary aggregate id.
      const isSubscription = payload.sourceAggregateId === subscriptionAggregateId(tenantId);
      if (!isSubscription && payload.sourceAggregateId !== paymentAggregateId(tenantId)) {
        throw new UnprocessableError("invalid_source_aggregate", {
          message: `billing-foundation: ${payload.sourceAggregateId} is not the subscription or payment stream of tenant ${tenantId}`,
        });
      }

      const stream = await ctx.events.fetchForWriting({
        aggregateId: payload.sourceAggregateId,
        aggregateType: isSubscription ? SUBSCRIPTION_AGGREGATE_TYPE : PAYMENT_AGGREGATE_TYPE,
      });

      let consentEvent: (typeof stream.events)[number] | undefined;
      let consent: CheckoutConsentRecordedPayload | undefined;
      for (const e of stream.events) {
        if (e.type !== CHECKOUT_CONSENT_RECORDED_EVENT_QN) continue;
        const parsed = checkoutConsentRecordedPayloadSchema.safeParse(e.payload);
        if (parsed.success && parsed.data.consentId === payload.consentId) {
          consentEvent = e;
          consent = parsed.data;
          break;
        }
      }
      if (!consentEvent || !consent) {
        ctx.obs.log?.warn(
          `[billing-foundation:issue-contract-confirmation] no recorded consent ${payload.consentId} on the stream; no mail sent`,
        );
        return {
          isSuccess: true as const,
          data: {
            issued: false,
            reason: "consent_not_found",
          } satisfies IssueContractConfirmationResult,
        };
      }

      const alreadyIssued = stream.events.some(
        (e) =>
          e.type === CONTRACT_CONFIRMATION_ISSUED_EVENT_QN &&
          contractConfirmationIssuedPayloadSchema.safeParse(e.payload).data?.consentId ===
            payload.consentId,
      );
      if (alreadyIssued) {
        return {
          isSuccess: true as const,
          data: {
            issued: false,
            reason: "already_issued",
          } satisfies IssueContractConfirmationResult,
        };
      }

      // Everything that can fail runs before the append, so a failed run
      // leaves no marker behind and the job retry starts clean.
      const recipient = recipientRowSchema.safeParse(
        await ctx.dispatch.queryAs(createSystemUser(tenantId), UserQueries.findForAuth, {
          id: consent.actorUserId,
        }),
      );
      const recipientEmail =
        recipient.success && recipient.data.isDeleted !== true
          ? await decryptStoredUserEmail(
              recipient.data.email,
              "billing-foundation:issue-contract-confirmation",
            )
          : null;
      if (!recipient.success || recipientEmail === null) {
        ctx.obs.log?.warn(
          `[billing-foundation:issue-contract-confirmation] recipient of consent ${payload.consentId} not found; no mail sent`,
        );
        return {
          isSuccess: true as const,
          data: {
            issued: false,
            reason: "recipient_not_found",
          } satisfies IssueContractConfirmationResult,
        };
      }

      const locale = resolveConsentLocale(consent.locale);
      const terms = await requireTemplateResolver(ctx, "billing-foundation").resolveTemplate({
        tenantId: SYSTEM_TENANT_ID,
        slug: consumerProtection.termsTextBlock,
        kind: TEXT_BLOCK_KIND,
        locale,
      });
      if (terms.version !== consent.termsTemplateVersion) {
        ctx.obs.log?.warn(
          `[billing-foundation:issue-contract-confirmation] terms text block changed since consent ${payload.consentId} (version ${consent.termsTemplateVersion} -> ${terms.version}); the mail carries the current text`,
        );
      }

      const documentsText = consent.documentsAcknowledged
        ? documentsAcknowledgementTextFor(consumerProtection, locale, consent.providerName)
        : undefined;
      const recordedTexts = recordedConsentCheckboxTexts(
        consent.consentTextVersion,
        locale,
        documentsText,
      );
      if (recordedTexts === undefined) {
        ctx.obs.log?.warn(
          `[billing-foundation:issue-contract-confirmation] consent text version ${consent.consentTextVersion} of consent ${payload.consentId} unknown; the mail names the version instead of a wording`,
        );
      }

      const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
      const tierLabel =
        consent.tier !== null && options.catalog
          ? translatedOrUndefined(
              i18n.t(options.catalog.tierLabelKey(consent.tier), locale),
              options.catalog.tierLabelKey(consent.tier),
            )
          : undefined;
      const itemLabel =
        consent.itemLabelKey !== undefined
          ? translatedOrUndefined(
              i18n.t(consent.itemLabelKey, locale, consent.itemLabelParams),
              consent.itemLabelKey,
            )
          : undefined;

      const issuedAtIso = options.now().toString();
      const variables = contractConfirmationVariables({
        consent,
        ...(recordedTexts !== undefined && { consentCheckboxTexts: recordedTexts }),
        timeZone: pickTimeZone(recipient.data.timezone, ctx.tz.tenant),
        ...(tierLabel !== undefined && { tierLabel }),
        ...(itemLabel !== undefined && { itemLabel }),
        consentGivenAtIso: consentEvent.createdAt.toString(),
        contractStartIso: issuedAtIso,
        ...(payload.currentPeriodEndIso !== undefined && {
          currentPeriodEndIso: payload.currentPeriodEndIso,
        }),
        vatNote: vatNoteFor(consumerProtection, consent.providerName),
        operatorEmail: consumerProtection.operatorEmail,
        termsContent: terms.content,
      });

      if (!ctx.notify) {
        throw new InternalError({
          message:
            "billing-foundation:issue-contract-confirmation: ctx.notify unavailable — the delivery feature must be mounted",
        });
      }

      // Append BEFORE notifying: appendOne carries the fetched stream version
      // as expectedVersion, so of two concurrent runs only one insert wins
      // (the other fails with a version conflict) and only the winner mails.
      const issued: ContractConfirmationIssuedPayload = {
        consentId: payload.consentId,
        issuedAtIso,
        locale,
        termsTemplateVersion: terms.version,
      };
      await stream.appendOne({ type: CONTRACT_CONFIRMATION_ISSUED_EVENT_QN, payload: issued });

      await ctx.notify(CONTRACT_CONFIRMATION_NOTIFICATION_TYPE, {
        route: { email: recipientEmail },
        data: variables,
        locale,
        priority: "critical",
      });

      return {
        isSuccess: true as const,
        data: { issued: true } satisfies IssueContractConfirmationResult,
      };
    },
  });
}
