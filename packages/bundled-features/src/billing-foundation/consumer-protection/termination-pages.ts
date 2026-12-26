// Routes of the public § 312k pages (/legal/kuendigen, /legal/cancel): form → review → confirm,
// no JavaScript.

import { type AnonymousExtraRoute, getSessionCookies } from "@cosmicdrift/kumiko-framework/api";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import * as z from "zod";
import {
  type PublicPageWrapLayout,
  redirectToCanonicalPath,
  slashVariantOf,
  wrapInLayout,
} from "../../page-render/index.ts";
import {
  CONTRACT_TERMINATION_DECLARATION_TYPES,
  type ContractTerminationDeclarationType,
} from "../events.ts";
import { SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  type ConsumerAddressForm,
  configuredConsumerAddressForm,
  DEFAULT_CONSUMER_ADDRESS_FORM,
} from "./address-form.ts";
import type { ConsentLocale } from "./consent-text.ts";
import {
  EMPTY_FORM,
  type FormValues,
  formPage,
  type PageContext,
  type RevocationLinkValues,
  rateLimitedPage,
  resultPage,
  reviewPage,
  revokeConfirmPage,
  revokeResultPage,
  withoutWithdrawalOnlyFields,
} from "./termination-page-views.ts";
import { requestContractTerminationSchema } from "./termination-request.ts";
import {
  REVOCATION_PATHS,
  type RevocationOutcome,
  revokeContractTerminationSchema,
} from "./termination-revoke.ts";
import { terminationTexts } from "./termination-texts.ts";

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

const DEFAULT_PATHS: Readonly<Record<ConsentLocale, string>> = {
  de: "/legal/kuendigen",
  en: "/legal/cancel",
};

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

type RouteDeps = {
  readonly app: { fetch: (request: Request, env?: unknown) => Response | Promise<Response> };
  readonly clientIp: string;
};

async function dispatchAnonymousWrite(
  c: Context,
  { app, clientIp }: RouteDeps,
  type: string,
  payload: Record<string, string | boolean>,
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
  deps: RouteDeps,
  values: FormValues,
  locale: ConsentLocale,
): Promise<
  | { readonly kind: "received"; readonly receivedAtIso: string }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "failed" }
> {
  const response = await dispatchAnonymousWrite(
    c,
    deps,
    SubscriptionFoundationHandlers.requestContractTermination,
    payloadOf(values, locale),
  );
  if (response.rateLimited) return { kind: "rate-limited" };
  const receivedAtIso = response.data?.receivedAtIso;
  if (response.ok && typeof receivedAtIso === "string") {
    return { kind: "received", receivedAtIso };
  }
  return { kind: "failed" };
}

const revocationOutcomeSchema = z.object({
  outcome: z.enum(["revoked", "already-revoked", "too-late", "invalid"]),
});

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

const revocationPreviewSchema = z.object({
  outcome: z.literal("valid"),
  receivedAtIso: z.string(),
  accountName: z.string().optional(),
  planName: z.string().optional(),
});

async function submitRevocation(
  c: Context,
  deps: RouteDeps,
  values: RevocationLinkValues,
): Promise<RevocationOutcome | "rate-limited"> {
  const response = await dispatchAnonymousWrite(
    c,
    deps,
    SubscriptionFoundationHandlers.revokeContractTermination,
    { requestId: values.requestId, token: values.token, tenantId: values.tenantId },
  );
  if (response.rateLimited) return "rate-limited";
  const outcome = revocationOutcomeSchema.safeParse(response.data);
  return response.ok && outcome.success ? outcome.data.outcome : "invalid";
}

// GET only previews the link and renders the confirmation form: mail scanners prefetch links,
// so the state change waits for the POST.
function revokeRoutesFor(ctx: PageContext): AnonymousExtraRoute[] {
  const revokePath = REVOCATION_PATHS[ctx.locale];
  return [
    {
      method: "GET",
      path: revokePath,
      entry: "anonymous",
      handler: async (c, deps) => {
        const values = revocationValuesOf(c.req.query());
        if (values === null) return revokeResultPage(ctx, "invalid");
        const response = await dispatchAnonymousWrite(
          c,
          deps,
          SubscriptionFoundationHandlers.revokeContractTermination,
          { ...values, preview: true },
        );
        if (response.rateLimited) return revokeResultPage(ctx, "rate-limited");
        const preview = revocationPreviewSchema.safeParse(response.data);
        if (response.ok && preview.success) {
          return revokeConfirmPage(ctx, revokePath, values, preview.data);
        }
        const outcome = revocationOutcomeSchema.safeParse(response.data);
        return revokeResultPage(
          ctx,
          response.ok && outcome.success ? outcome.data.outcome : "invalid",
        );
      },
    },
    {
      method: "POST",
      path: revokePath,
      entry: "anonymous",
      handler: async (c, deps) => {
        const values = revocationValuesOf(await c.req.parseBody());
        if (values === null) return revokeResultPage(ctx, "invalid");
        return revokeResultPage(ctx, await submitRevocation(c, deps, values));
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

        const outcome = await submitDeclaration(c, deps, values, locale);
        if (outcome.kind === "received") {
          return resultPage(ctx, outcome.receivedAtIso);
        }
        if (outcome.kind === "rate-limited") return rateLimitedPage(ctx);
        const { page } = terminationTexts(locale, addressForm);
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
