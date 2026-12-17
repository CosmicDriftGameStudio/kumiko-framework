// Public § 312k pages (/legal/kuendigen, /legal/cancel): form → review → confirm,
// no JavaScript. Every echoed value goes through escapeHtml/escapeHtmlAttr.

import { type AnonymousExtraRoute, getSessionCookies } from "@cosmicdrift/kumiko-framework/api";
import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import * as z from "zod";
import {
  type PublicPageWrapLayout,
  redirectToCanonicalPath,
  securePageHeaders,
  slashVariantOf,
  wrapInLayout,
} from "../../page-render/index.ts";
import {
  CONTRACT_TERMINATION_DECLARATION_TYPES,
  CONTRACT_TERMINATION_KINDS,
  type ContractTerminationDeclarationType,
} from "../events.ts";
import { SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  type ConsumerAddressForm,
  configuredConsumerAddressForm,
  DEFAULT_CONSUMER_ADDRESS_FORM,
} from "./address-form.ts";
import type { ConsentLocale } from "./consent-text.ts";
import { formatReceivedAt } from "./termination-mail.ts";
import { requestContractTerminationSchema } from "./termination-request.ts";
import {
  REVOCATION_PATHS,
  type RevocationOutcome,
  revokeContractTerminationSchema,
} from "./termination-revoke.ts";
import { type PageTexts, terminationTexts } from "./termination-texts.ts";

export type ContractTerminationRoutesOptions = {
  readonly paths?: Readonly<Partial<Record<ConsentLocale, string>>>;
  /** Layout around every page (form, review, result, 429, error). Default:
   *  the minimal `wrapInLayout` skeleton. The page headers (CSP with
   *  `script-src 'none'`, framing, no-store) stay with the framework, so the
   *  layout must work without JavaScript and only returns the HTML string. */
  readonly wrapLayout?: PublicPageWrapLayout;
  /** Overrides the German wording of the pages. Without it the pages follow
   *  `consumerProtection.addressForm` of billing-foundation (default `"informal"`, "du"). */
  readonly addressForm?: ConsumerAddressForm;
};

const PAGE_SLUG = "contract-termination";

/** Exposed as `data-kumiko-page-step` on the page root so a wrapping layout can
 *  tell the steps apart without matching page text. */
type TerminationPageStep =
  | "form"
  | "review"
  | "result"
  | "rate-limited"
  | "revoke-confirm"
  | "revoke-result";

// Everything a page render needs besides its own content.
type PageContext = {
  readonly locale: ConsentLocale;
  readonly addressForm: ConsumerAddressForm;
  readonly path: string;
  readonly wrapLayout: PublicPageWrapLayout;
  readonly alternates: Readonly<Record<ConsentLocale, string>>;
};

const DEFAULT_PATHS: Readonly<Record<ConsentLocale, string>> = {
  de: "/legal/kuendigen",
  en: "/legal/cancel",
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
type FormValues = Readonly<Record<FormField, string>>;

const EMPTY_TEXT = "";

const EMPTY_FORM: FormValues = {
  declarationType: "termination",
  terminationKind: "ordinary",
  name: "",
  email: "",
  customerReference: "",
  contractReference: "",
  reason: EMPTY_TEXT,
};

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

async function readForm(c: Context): Promise<{ step: string; values: FormValues }> {
  const body = await c.req.parseBody();
  const text = (key: string): string => {
    const value = body[key];
    return typeof value === "string" ? value : "";
  };
  return {
    step: text("step"),
    values: {
      declarationType: text("declarationType"),
      terminationKind: text("terminationKind"),
      name: text("name").trim(),
      email: text("email").trim(),
      customerReference: text("customerReference").trim(),
      contractReference: text("contractReference").trim(),
      reason: text("reason").trim(),
    },
  };
}

// A withdrawal has no termination kind and no reason. Only what leaves the form step drops them:
// a re-rendered form keeps the typed values in case the declarant switches back.
function withoutWithdrawalOnlyFields(values: FormValues): FormValues {
  return values.declarationType === "withdrawal"
    ? { ...values, terminationKind: EMPTY_FORM.terminationKind, reason: EMPTY_TEXT }
    : values;
}

function payloadOf(formValues: FormValues, locale: ConsentLocale): Record<string, string> {
  const values = withoutWithdrawalOnlyFields(formValues);
  return {
    declarationType: values.declarationType,
    terminationKind: values.terminationKind,
    name: values.name,
    email: values.email,
    locale,
    ...(values.customerReference !== "" && { customerReference: values.customerReference }),
    ...(values.contractReference !== "" && { contractReference: values.contractReference }),
    ...(values.reason !== "" && { reason: values.reason }),
  };
}

function validationMessages(
  values: FormValues,
  locale: ConsentLocale,
  addressForm: ConsumerAddressForm,
): readonly string[] {
  const parsed = requestContractTerminationSchema.safeParse(payloadOf(values, locale));
  if (parsed.success) return [];
  const page = terminationTexts(locale, addressForm).page;
  const byField: Readonly<Record<string, string>> = {
    name: page.errorName,
    email: page.errorEmail,
    reason: page.errorReason,
    declarationType: page.errorChoice,
    terminationKind: page.errorChoice,
  };
  return [
    ...new Set(
      parsed.error.issues.map((issue) => byField[String(issue.path[0])] ?? page.errorGeneric),
    ),
  ];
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
): string {
  return options
    .map(
      (option) =>
        `<label><input type="radio" name="${name}" value="${escapeHtmlAttr(option)}"${
          option === selected ? " checked" : ""
        }> ${escapeHtml(labels[option])}</label><br>`,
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

/** Query parameter that preselects the declaration type of the form. */
const TERMINATION_TYPE_QUERY_PARAM = "type";

function preselectedDeclarationType(raw: string | undefined): FormValues["declarationType"] {
  return isOneOf(CONTRACT_TERMINATION_DECLARATION_TYPES, raw) ? raw : EMPTY_FORM.declarationType;
}

/** Path of the public termination page, optionally preselecting the declaration type, e.g. for
 *  the § 356a withdrawal button: `terminationPagePath("de", { declarationType: "withdrawal" })`
 *  gives `/legal/kuendigen?type=withdrawal`. `paths` must match the routes' `paths` option. */
export function terminationPagePath(
  locale: ConsentLocale,
  options: {
    readonly declarationType?: ContractTerminationDeclarationType;
    readonly paths?: ContractTerminationRoutesOptions["paths"];
  } = {},
): string {
  const path = options.paths?.[locale] ?? DEFAULT_PATHS[locale];
  return options.declarationType === undefined
    ? path
    : `${path}?${TERMINATION_TYPE_QUERY_PARAM}=${options.declarationType}`;
}

// Switching the radio needs no JavaScript: the heading, lead, kind, earliest-date sentence and reason
// follow the checked declaration type, and the server drops the termination-only fields for a withdrawal anyway.
// The selector sits on body because the heading is outside the form. A browser without :has() keeps
// the variant the server rendered: the wrapper class hides the other one by default.
const WITHDRAWAL_CHECKED_SELECTOR =
  'body:has(input[name="declarationType"][value="withdrawal"]:checked)';
const DECLARATION_TYPE_SWITCH_CSS = `${WITHDRAWAL_CHECKED_SELECTOR} .termination-only{display:none}body:not(:has(input[name="declarationType"][value="withdrawal"]:checked)) .withdrawal-only{display:none}`;
const SERVER_VARIANT_HIDING_RULE =
  ".decl-termination .withdrawal-only,.decl-withdrawal .termination-only";
const DECLARATION_TYPE_CSS = `${SERVER_VARIANT_HIDING_RULE}{display:none}@supports selector(:has(a)){${SERVER_VARIANT_HIDING_RULE}{display:revert}${DECLARATION_TYPE_SWITCH_CSS}}`;

function formPage(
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
  )}</fieldset>
<fieldset data-kumiko-field-group="terminationKind" class="termination-only"><legend>${escapeHtml(page.kindHeading)}</legend>${radioGroup(
    "terminationKind",
    CONTRACT_TERMINATION_KINDS,
    texts.terminationKindLabel,
    values.terminationKind,
  )}<p>${escapeHtml(page.earliestDate)}</p></fieldset>
${textField("name", page.nameLabel, values.name, { required: true, maxlength: 200 })}
${textField("email", page.emailLabel, values.email, { type: "email", required: true, maxlength: 254 })}
${textField("customerReference", page.customerReferenceLabel, values.customerReference, { maxlength: 200 })}
${textField("contractReference", page.contractReferenceLabel, values.contractReference, { maxlength: 200, hint: page.contractReferenceHint })}
<p data-kumiko-field-group="reason" class="termination-only"><label>${escapeHtml(page.reasonLabel)} (${escapeHtml(page.reasonHint)})<br><textarea name="reason" rows="5" maxlength="2000">${escapeHtml(values.reason)}</textarea></label></p>
<p><button type="submit" data-kumiko-button="review">${escapeHtml(page.reviewButton)}</button></p>
</form>
</div>`;
  return htmlResponse(ctx, "form", title, body, status);
}

function hiddenInputs(values: FormValues): string {
  return FORM_FIELDS.map(
    (field) => `<input type="hidden" name="${field}" value="${escapeHtmlAttr(values[field])}">`,
  ).join("\n");
}

function reviewPage(ctx: PageContext, formValues: FormValues): Response {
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
  const row = (label: string, value: string): string =>
    value === ""
      ? ""
      : `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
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

function resultPage(ctx: PageContext, receivedAtIso: string, requestId: string): Response {
  const { locale } = ctx;
  const { page } = terminationTexts(locale, ctx.addressForm);
  const body = `<h1>${escapeHtml(page.resultTitle)}</h1>
<p>${escapeHtml(page.resultLead)}</p>
<p>${escapeHtml(page.resultReceivedAt)}: <strong>${escapeHtml(formatReceivedAt(receivedAtIso, locale))}</strong></p>
<p>${escapeHtml(page.resultRequestId)}: <code>${escapeHtml(requestId)}</code></p>
<p>${escapeHtml(page.resultMailNote)}</p>`;
  return htmlResponse(ctx, "result", page.resultTitle, body, 200);
}

type WriteResponseBody = {
  readonly isSuccess?: boolean;
  readonly data?: { readonly requestId?: unknown; readonly receivedAtIso?: unknown };
  readonly error?: { readonly code?: unknown };
};

const RATE_LIMITED_CODE = "rate_limited";

const TENANT_HEADER = "x-tenant";
// Exactly what the anonymous tenant resolution reads. The resolver and its
// trust rules still decide; the re-entry only sees what a direct /api/write
// from this client would see. Never the session cookie or Authorization (the
// handler is anonymous) and never X-Forwarded-For (the resolved clientIp
// travels as env).
const FORWARDED_TENANT_HEADERS = [
  "host",
  "x-forwarded-host",
  "x-forwarded-proto",
  TENANT_HEADER,
] as const;

function reentryHeaders(c: Context): Headers {
  const headers = new Headers({ "content-type": "application/json" });
  for (const name of FORWARDED_TENANT_HEADERS) {
    const value = c.req.header(name);
    if (value !== undefined) headers.set(name, value);
  }
  const tenantCookieName = getSessionCookies(c).names.tenant;
  const tenantCookie = getCookie(c, tenantCookieName);
  if (tenantCookie !== undefined) {
    headers.set("cookie", `${tenantCookieName}=${encodeURIComponent(tenantCookie)}`);
  }
  return headers;
}

type PageApp = { fetch: (request: Request, env?: unknown) => Response | Promise<Response> };

async function dispatchAnonymousWrite(
  c: Context,
  app: PageApp,
  clientIp: string,
  type: string,
  payload: Record<string, string>,
): Promise<{
  readonly rateLimited: boolean;
  readonly ok: boolean;
  readonly data: WriteResponseBody["data"];
}> {
  // deps.write only resolves a session user under /api/*; this page lives
  // outside it, so it re-enters the dispatcher through the app like the
  // user-export by-token route. The resolved clientIp as env keeps the
  // handler's per-IP rate limit per visitor instead of one shared bucket;
  // the forwarded host headers let a host-based tenant resolver see this
  // visitor's host.
  const response = await app.fetch(
    new Request(`${new URL(c.req.url).origin}/api/write`, {
      method: "POST",
      headers: reentryHeaders(c),
      body: JSON.stringify({ type, payload }),
    }),
    clientIp,
  );
  const parsed: WriteResponseBody | null = await response.json().catch(() => null);
  return {
    rateLimited: response.status === 429 || parsed?.error?.code === RATE_LIMITED_CODE,
    ok: response.ok && parsed?.isSuccess === true,
    data: parsed?.data,
  };
}

async function submitDeclaration(
  c: Context,
  app: PageApp,
  clientIp: string,
  values: FormValues,
  locale: ConsentLocale,
): Promise<
  | { readonly kind: "received"; readonly requestId: string; readonly receivedAtIso: string }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "failed" }
> {
  const response = await dispatchAnonymousWrite(
    c,
    app,
    clientIp,
    SubscriptionFoundationHandlers.requestContractTermination,
    payloadOf(values, locale),
  );
  if (response.rateLimited) return { kind: "rate-limited" };
  const requestId = response.data?.requestId;
  const receivedAtIso = response.data?.receivedAtIso;
  if (response.ok && typeof requestId === "string" && typeof receivedAtIso === "string") {
    return { kind: "received", requestId, receivedAtIso };
  }
  return { kind: "failed" };
}

const revocationOutcomeSchema = z.object({
  outcome: z.enum(["revoked", "already-revoked", "too-late", "invalid"]),
});

type RevocationLinkValues = z.infer<typeof revokeContractTerminationSchema>;

// Missing or malformed link parameters answer like a wrong token.
function revocationValuesOf(source: Record<string, unknown>): RevocationLinkValues | null {
  const text = (key: string): string => {
    const value = source[key];
    return typeof value === "string" ? value : "";
  };
  const parsed = revokeContractTerminationSchema.safeParse({
    requestId: text("r"),
    token: text("t"),
    tenantId: text("tenant"),
  });
  return parsed.success ? parsed.data : null;
}

async function submitRevocation(
  c: Context,
  app: PageApp,
  clientIp: string,
  values: RevocationLinkValues,
): Promise<RevocationOutcome | "rate-limited"> {
  const response = await dispatchAnonymousWrite(
    c,
    app,
    clientIp,
    SubscriptionFoundationHandlers.revokeContractTermination,
    values,
  );
  if (response.rateLimited) return "rate-limited";
  const outcome = revocationOutcomeSchema.safeParse(response.data);
  return response.ok && outcome.success ? outcome.data.outcome : "invalid";
}

function revokeConfirmPage(
  ctx: PageContext,
  revokePath: string,
  values: RevocationLinkValues,
): Response {
  const { revoke } = terminationTexts(ctx.locale, ctx.addressForm).page;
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
<form method="post" action="${escapeHtmlAttr(revokePath)}" data-kumiko-form="contract-termination-revoke">
${hidden}
<button type="submit" data-kumiko-button="revoke">${escapeHtml(revoke.confirmButton)}</button>
</form>`;
  return htmlResponse(ctx, "revoke-confirm", revoke.confirmTitle, body, 200);
}

function revokeResultPage(ctx: PageContext, outcome: RevocationOutcome | "rate-limited"): Response {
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

// GET only renders the confirmation form: mail scanners prefetch links, so the
// state change waits for the POST.
function revokeRoutesFor(ctx: PageContext): AnonymousExtraRoute[] {
  const revokePath = REVOCATION_PATHS[ctx.locale];
  return [
    {
      method: "GET",
      path: revokePath,
      entry: "anonymous",
      handler: (c) => {
        const values = revocationValuesOf(c.req.query());
        return values === null
          ? revokeResultPage(ctx, "invalid")
          : revokeConfirmPage(ctx, revokePath, values);
      },
    },
    {
      method: "POST",
      path: revokePath,
      entry: "anonymous",
      handler: async (c, deps) => {
        const values = revocationValuesOf(await c.req.parseBody());
        if (values === null) return revokeResultPage(ctx, "invalid");
        return revokeResultPage(ctx, await submitRevocation(c, deps.app, deps.clientIp, values));
      },
    },
  ];
}

function routesFor(ctx: PageContext): AnonymousExtraRoute[] {
  const { locale, path, addressForm } = ctx;
  const slashVariant = slashVariantOf(path);
  return [
    {
      method: "GET",
      path,
      entry: "anonymous",
      handler: (c) => {
        const type = preselectedDeclarationType(c.req.query(TERMINATION_TYPE_QUERY_PARAM));
        return formPage(ctx, { ...EMPTY_FORM, declarationType: type }, [], 200);
      },
    },
    // GET also serves HEAD; POST gets no alias (a redirect would drop the body).
    ...(slashVariant === null
      ? []
      : [
          {
            method: "GET" as const,
            path: slashVariant,
            entry: "anonymous" as const,
            handler: (c: Context) => redirectToCanonicalPath(c.req.url, path),
          },
        ]),
    {
      method: "POST",
      path,
      entry: "anonymous",
      handler: async (c, deps) => {
        const { step, values } = await readForm(c);
        if (step === "edit") return formPage(ctx, values, [], 200);
        const messages = validationMessages(values, locale, addressForm);
        if (messages.length > 0) return formPage(ctx, values, messages, 400);
        if (step !== "confirm") return reviewPage(ctx, values);

        const outcome = await submitDeclaration(c, deps.app, deps.clientIp, values, locale);
        const { page } = terminationTexts(locale, addressForm);
        if (outcome.kind === "received") {
          return resultPage(ctx, outcome.receivedAtIso, outcome.requestId);
        }
        if (outcome.kind === "rate-limited") {
          return htmlResponse(
            ctx,
            "rate-limited",
            page.rateLimitedTitle,
            `<h1>${escapeHtml(page.rateLimitedTitle)}</h1><p>${escapeHtml(page.rateLimitedBody)}</p>`,
            429,
          );
        }
        return formPage(ctx, values, [page.errorGeneric], 400);
      },
    },
  ];
}

/** GET + POST pages for de (`/legal/kuendigen`) and en (`/legal/cancel`);
 *  mount via the app's `extraRoutes`. The other trailing-slash form of each
 *  path 301-redirects (GET/HEAD) to the configured path. */
export function createContractTerminationRoutes(
  options: ContractTerminationRoutesOptions = {},
): AnonymousExtraRoute[] {
  const alternates: Readonly<Record<ConsentLocale, string>> = {
    de: options.paths?.de ?? DEFAULT_PATHS.de,
    en: options.paths?.en ?? DEFAULT_PATHS.en,
  };
  const wrapLayout = options.wrapLayout ?? wrapInLayout;
  const routesForForm = (addressForm: ConsumerAddressForm) =>
    (["de", "en"] as const).flatMap((locale) => {
      const pageContext = { locale, addressForm, path: alternates[locale], wrapLayout, alternates };
      return [...routesFor(pageContext), ...revokeRoutesFor(pageContext)];
    });
  const informalRoutes = routesForForm("informal");
  const formalRoutes = routesForForm("formal");
  // The form is only known at request time, from the registered billing-foundation feature.
  return informalRoutes.map((route, index) => ({
    ...route,
    handler: (c, deps) => {
      const addressForm =
        options.addressForm ??
        configuredConsumerAddressForm(deps.registry) ??
        DEFAULT_CONSUMER_ADDRESS_FORM;
      const formal = formalRoutes[index];
      return (addressForm === "formal" && formal !== undefined ? formal : route).handler(c, deps);
    },
  }));
}
