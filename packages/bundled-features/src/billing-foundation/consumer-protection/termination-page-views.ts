// HTML of the § 312k pages. Every echoed value goes through escapeHtml/escapeHtmlAttr.

import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type * as z from "zod";
import { type PublicPageWrapLayout, securePageHeaders } from "../../page-render/index.ts";
import { CONTRACT_TERMINATION_DECLARATION_TYPES, CONTRACT_TERMINATION_KINDS } from "../events.ts";
import { contractTerminationReference } from "../web/constants.ts";
import type { ConsumerAddressForm } from "./address-form.ts";
import type { ConsentLocale } from "./consent-text.ts";
import type { ContractSummary } from "./contract-summary.ts";
import { formatReceivedAt } from "./termination-mail.ts";
import type { RevocationOutcome, revokeContractTerminationSchema } from "./termination-revoke.ts";
import { type PageTexts, terminationTexts } from "./termination-texts.ts";

const PAGE_SLUG = "contract-termination";

/** Exposed as `data-kumiko-page-step` on the page root so a wrapping layout can
 *  tell the steps apart without matching page text. */
type TerminationPageStep =
  "form" | "review" | "result" | "rate-limited" | "revoke-confirm" | "revoke-result";

// Everything a page render needs besides its own content.
export type PageContext = {
  readonly locale: ConsentLocale;
  readonly addressForm: ConsumerAddressForm;
  readonly path: string;
  readonly wrapLayout: PublicPageWrapLayout;
  readonly alternates: Readonly<Record<ConsentLocale, string>>;
};

const FORM_FIELDS = [
  "declarationType",
  "terminationKind",
  "name",
  "email",
  "customerReference",
  "contractReference",
  "reason",
] as const;
type FormField = (typeof FORM_FIELDS)[number];
export type FormValues = Readonly<Record<FormField, string>>;

const EMPTY_TEXT = "";

export const EMPTY_FORM: FormValues = {
  declarationType: "termination",
  terminationKind: "ordinary",
  name: "",
  email: "",
  customerReference: "",
  contractReference: "",
  reason: EMPTY_TEXT,
};

// A withdrawal has no termination kind and no reason. Only what leaves the form step drops them:
// a re-rendered form keeps the typed values in case the declarant switches back.
export function withoutWithdrawalOnlyFields(values: FormValues): FormValues {
  return values.declarationType === "withdrawal"
    ? { ...values, terminationKind: EMPTY_FORM.terminationKind, reason: EMPTY_TEXT }
    : values;
}

// The shared security headers leave framing to SAMEORIGIN; this form must
// never be framed (clickjacking a "cancel now" button).
function pageHeaders(): Record<string, string> {
  const headers = securePageHeaders(
    {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
    { "frame-ancestors": "'none'", "form-action": "'self'" },
  );
  return {
    ...headers,
    "x-frame-options": "DENY",
    // The revoke link carries its token in the query string.
    "referrer-policy": "no-referrer",
  };
}

function htmlResponse(
  ctx: PageContext,
  step: TerminationPageStep,
  title: string,
  bodyHtml: string,
  status: 200 | 400 | 429,
): Response {
  const root = `<div data-kumiko-page="${PAGE_SLUG}" data-kumiko-page-step="${step}">\n${bodyHtml}\n</div>`;
  return new Response(
    ctx.wrapLayout({
      title,
      bodyHtml: root,
      lang: ctx.locale,
      slug: PAGE_SLUG,
      alternates: ctx.alternates,
    }),
    { status, headers: pageHeaders() },
  );
}

function errorsHtml(messages: readonly string[], page: PageTexts): string {
  if (messages.length === 0) return "";
  return `<div role="alert"><h2>${escapeHtml(page.errorsHeading)}</h2><ul>${messages
    .map((message) => `<li>${escapeHtml(message)}</li>`)
    .join("")}</ul></div>`;
}

function radioGroup<T extends string>(
  name: FormField,
  options: readonly T[],
  labels: Readonly<Record<T, string>>,
  selected: string,
  hints: Readonly<Record<T, string>>,
): string {
  return options
    .map(
      (option) =>
        `<p><label><input type="radio" name="${name}" value="${escapeHtmlAttr(option)}"${
          option === selected ? " checked" : ""
        }> ${escapeHtml(labels[option])}</label><br><span data-kumiko-field-hint>${escapeHtml(hints[option])}</span></p>`,
    )
    .join("");
}

function textField(
  name: FormField,
  label: string,
  value: string,
  attributes: {
    readonly type?: string;
    readonly required?: boolean;
    readonly maxlength: number;
    readonly hint?: string;
  },
): string {
  const hint =
    attributes.hint === undefined
      ? ""
      : `<br><span data-kumiko-field-hint>${escapeHtml(attributes.hint)}</span>`;
  return `<p data-kumiko-field-group="${name}"><label>${escapeHtml(label)}${hint}<br><input type="${escapeHtmlAttr(attributes.type ?? "text")}" name="${name}" value="${escapeHtmlAttr(value)}" maxlength="${attributes.maxlength}"${
    attributes.required ? " required" : ""
  }></label></p>`;
}

// Switching the radio needs no JavaScript: the heading, lead, kind and reason
// follow the checked declaration type, and the server drops the termination-only fields for a withdrawal anyway.
// The selector sits on body because the heading is outside the form. A browser without :has() keeps
// the variant the server rendered: the wrapper class hides the other one by default.
const WITHDRAWAL_CHECKED_SELECTOR =
  'body:has(input[name="declarationType"][value="withdrawal"]:checked)';
const DECLARATION_TYPE_SWITCH_CSS = `${WITHDRAWAL_CHECKED_SELECTOR} .termination-only{display:none}body:not(:has(input[name="declarationType"][value="withdrawal"]:checked)) .withdrawal-only{display:none}`;
const SERVER_VARIANT_HIDING_RULE =
  ".decl-termination .withdrawal-only,.decl-withdrawal .termination-only";
// The reason only belongs to an extraordinary termination. A browser without :has() shows it always.
const ORDINARY_REASON_HIDING_RULE =
  'body:has(input[name="terminationKind"][value="ordinary"]:checked) [data-kumiko-field-group="reason"]{display:none}';
const DECLARATION_TYPE_CSS = `${SERVER_VARIANT_HIDING_RULE}{display:none}@supports selector(:has(a)){${SERVER_VARIANT_HIDING_RULE}{display:revert}${DECLARATION_TYPE_SWITCH_CSS}${ORDINARY_REASON_HIDING_RULE}}`;

export function formPage(
  ctx: PageContext,
  values: FormValues,
  messages: readonly string[],
  status: 200 | 400,
): Response {
  const { locale, path } = ctx;
  const texts = terminationTexts(locale, ctx.addressForm);
  const { page } = texts;
  const title = values.declarationType === "withdrawal" ? page.withdrawalTitle : page.title;
  const body = `<style>${DECLARATION_TYPE_CSS}</style>
<div class="decl-${values.declarationType === "withdrawal" ? "withdrawal" : "termination"}">
<div class="termination-only"><h1>${escapeHtml(page.title)}</h1>
<p>${escapeHtml(page.lead)}</p></div>
<div class="withdrawal-only"><h1>${escapeHtml(page.withdrawalTitle)}</h1>
<p>${escapeHtml(page.withdrawalLead)}</p></div>
${errorsHtml(messages, page)}
<form method="post" action="${escapeHtmlAttr(path)}" data-kumiko-form="contract-termination">
<input type="hidden" name="step" value="review">
<fieldset data-kumiko-field-group="declarationType"><legend>${escapeHtml(page.declarationTypeHeading)}</legend>${radioGroup(
    "declarationType",
    CONTRACT_TERMINATION_DECLARATION_TYPES,
    texts.declarationTypeLabel,
    values.declarationType,
    page.declarationTypeHint,
  )}</fieldset>
<fieldset data-kumiko-field-group="terminationKind" class="termination-only"><legend>${escapeHtml(page.kindHeading)}</legend>${radioGroup(
    "terminationKind",
    CONTRACT_TERMINATION_KINDS,
    texts.terminationKindLabel,
    values.terminationKind,
    { ordinary: page.earliestDate, extraordinary: page.extraordinaryHint },
  )}</fieldset>
${textField("name", page.nameLabel, values.name, { required: true, maxlength: 200 })}
${textField("email", page.emailLabel, values.email, { type: "email", required: true, maxlength: 254 })}
<p data-kumiko-field-group="reason" class="termination-only"><label>${escapeHtml(page.reasonLabel)} (${escapeHtml(page.reasonHint)})<br><textarea name="reason" rows="5" maxlength="2000">${escapeHtml(values.reason)}</textarea></label></p>
<details data-kumiko-form-more${values.customerReference || values.contractReference ? " open" : ""}><summary>${escapeHtml(page.moreDetails)}</summary>
${textField("customerReference", page.customerReferenceLabel, values.customerReference, { maxlength: 200 })}
${textField("contractReference", page.contractReferenceLabel, values.contractReference, { maxlength: 200, hint: page.contractReferenceHint })}
</details>
<p><button type="submit" data-kumiko-button="review">${escapeHtml(page.reviewButton)}</button></p>
</form>
</div>`;
  return htmlResponse(ctx, "form", title, body, status);
}

function row(label: string, value: string | undefined): string {
  return value === undefined || value === ""
    ? ""
    : `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
}

function hiddenInputs(values: FormValues): string {
  return FORM_FIELDS.map(
    (field) => `<input type="hidden" name="${field}" value="${escapeHtmlAttr(values[field])}">`,
  ).join("\n");
}

export function reviewPage(ctx: PageContext, formValues: FormValues): Response {
  const values = withoutWithdrawalOnlyFields(formValues);
  const { locale, path } = ctx;
  const texts = terminationTexts(locale, ctx.addressForm);
  const { page } = texts;
  // validationMessages already proved the enum values.
  const declarationType = isOneOf(CONTRACT_TERMINATION_DECLARATION_TYPES, values.declarationType)
    ? values.declarationType
    : "termination";
  const terminationKind = isOneOf(CONTRACT_TERMINATION_KINDS, values.terminationKind)
    ? values.terminationKind
    : "ordinary";
  const body = `<h1>${escapeHtml(page.reviewTitle)}</h1>
<p>${escapeHtml(page.reviewLead)}</p>
<table data-kumiko-review-table>
${row(texts.declarationType, texts.declarationTypeLabel[declarationType])}
${declarationType === "withdrawal" ? "" : row(texts.terminationKind, texts.terminationKindLabel[terminationKind])}
${row(texts.name, values.name)}
${row(texts.email, values.email)}
${row(texts.customerReference, values.customerReference)}
${row(texts.contractReference, values.contractReference)}
${row(texts.reasonFieldLabel, values.reason)}
</table>
<form method="post" action="${escapeHtmlAttr(path)}" data-kumiko-form="contract-termination-review">
${hiddenInputs(values)}
<button type="submit" name="step" value="confirm" data-kumiko-button="confirm">${escapeHtml(page.confirmButton[declarationType])}</button>
<button type="submit" name="step" value="edit" data-kumiko-button="back">${escapeHtml(page.backButton)}</button>
</form>`;
  return htmlResponse(ctx, "review", page.reviewTitle, body, 200);
}

export function resultPage(ctx: PageContext, receivedAtIso: string): Response {
  const { locale } = ctx;
  const { page } = terminationTexts(locale, ctx.addressForm);
  const body = `<h1>${escapeHtml(page.resultTitle)}</h1>
<p>${escapeHtml(page.resultLead)}</p>
<p>${escapeHtml(page.resultReceivedAt)}: <strong>${escapeHtml(formatReceivedAt(receivedAtIso, locale))}</strong></p>
<p>${escapeHtml(page.resultMailNote)}</p>`;
  return htmlResponse(ctx, "result", page.resultTitle, body, 200);
}

export function rateLimitedPage(ctx: PageContext): Response {
  const { page } = terminationTexts(ctx.locale, ctx.addressForm);
  return htmlResponse(
    ctx,
    "rate-limited",
    page.rateLimitedTitle,
    `<h1>${escapeHtml(page.rateLimitedTitle)}</h1><p>${escapeHtml(page.rateLimitedBody)}</p>`,
    429,
  );
}

export type RevocationLinkValues = z.infer<typeof revokeContractTerminationSchema>;

export function revokeConfirmPage(
  ctx: PageContext,
  revokePath: string,
  values: RevocationLinkValues,
  contract: ContractSummary & { readonly receivedAtIso: string },
): Response {
  const texts = terminationTexts(ctx.locale, ctx.addressForm);
  const { revoke } = texts.page;
  const hidden = (
    [
      ["r", values.requestId],
      ["t", values.token],
      ["tenant", values.tenantId],
    ] as const
  )
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtmlAttr(name)}" value="${escapeHtmlAttr(value ?? "")}">`,
    )
    .join("\n");
  const body = `<h1>${escapeHtml(revoke.confirmTitle)}</h1>
<p>${escapeHtml(revoke.confirmLead)}</p>
<table data-kumiko-review-table>
${row(texts.account, contract.accountName)}
${row(texts.plan, contract.planName)}
${row(texts.receivedAt, formatReceivedAt(contract.receivedAtIso, ctx.locale))}
${row(texts.requestId, contractTerminationReference(values.requestId))}
</table>
<form method="post" action="${escapeHtmlAttr(revokePath)}" data-kumiko-form="contract-termination-revoke">
${hidden}
<button type="submit" data-kumiko-button="revoke">${escapeHtml(revoke.confirmButton)}</button>
</form>`;
  return htmlResponse(ctx, "revoke-confirm", revoke.confirmTitle, body, 200);
}

export function revokeResultPage(
  ctx: PageContext,
  outcome: RevocationOutcome | "rate-limited",
): Response {
  const { page } = terminationTexts(ctx.locale, ctx.addressForm);
  const { revoke } = page;
  const simple = (title: string, text: string, status: 200 | 400 | 429): Response =>
    htmlResponse(
      ctx,
      "revoke-result",
      title,
      `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>`,
      status,
    );
  switch (outcome) {
    case "revoked":
      return simple(revoke.revokedTitle, revoke.revokedBody, 200);
    case "already-revoked":
      return simple(revoke.alreadyRevokedTitle, revoke.alreadyRevokedBody, 200);
    case "too-late":
      return simple(revoke.tooLateTitle, revoke.tooLateBody, 200);
    case "rate-limited":
      return simple(page.rateLimitedTitle, page.rateLimitedBody, 429);
    case "invalid":
      return simple(revoke.invalidTitle, revoke.invalidBody, 400);
  }
}
