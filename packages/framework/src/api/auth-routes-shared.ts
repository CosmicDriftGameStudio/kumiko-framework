import {
  isWriteQualifiedName,
  type WriteContract,
  writeContract,
} from "@cosmicdrift/kumiko-types/handler-contract";
import type { Context, Hono } from "hono";
import * as z from "zod";
import { createAnonymousUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { NotFoundError } from "../errors/index.ts";
import { toClientWriteErrorInfo, type WriteErrorInfo } from "../errors/write-error-info.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import type { Dispatcher } from "../pipeline/dispatcher.ts";
import { LOGIN_LINK_SOURCE_PATTERN } from "../utils/login-link-source.ts";
import { MAX_RETURN_PATH_LENGTH } from "../utils/return-path-limit.ts";
import { toContentfulStatus } from "./contentful-status.ts";

const log = createFallbackLogger("kumiko");

// login-with-link runs the account's mfaStatusChecker itself and answers invalid_login_link when a
// second factor is due, so it is the one exchange handler that may boot next to MFA. Fixed here on
// purpose: an app-supplied list would let any handler past the boot check.
const MFA_SELF_GATED_EXCHANGE_HANDLER = "auth-email-password:write:login-with-link";

// The exchange route mints sessions without a second factor, so next to MFA every other handler
// is a way around it.
export function exchangeHandlersWithoutMfaGate(
  exchangeHandlers: Readonly<Record<string, string>> | undefined,
): readonly string[] {
  return Object.values(exchangeHandlers ?? {}).filter(
    (qn) => qn !== MFA_SELF_GATED_EXCHANGE_HANDLER,
  );
}

// Content is checked where the mail link is built (bundled-features knows the path rules); a bad
// value must never void the whole body, or the request would silently send no mail.
const returnToField = z.string().max(MAX_RETURN_PATH_LENGTH).optional().catch(undefined);

// Cross-device try-first handover: an optional tenant-handover grant the signup-request
// route forwards to the handler for server-side verification and binding —
// the grant itself never appears anywhere else (URL, mail, log, response).
export const SignupRequestBody = z.object({
  email: z.email(),
  handover: z
    .object({
      entityType: z.string().min(1).max(200),
      token: z.string().min(1).max(4096),
    })
    .optional(),
  returnTo: returnToField,
  // Consent fields are checked by the handler; a malformed value reads as "no consent" instead of voiding the signup.
  marketingConsent: z.boolean().optional().catch(undefined),
  source: z.enum(["web", "app"]).optional().catch(undefined),
});

// A sign-in link is requested either for an address or, from the page of a dead link, by that
// link's token. The handler enforces that one of the two is present.
export const LoginLinkRequestBody = z.object({
  email: z.email().optional(),
  token: z.string().min(1).max(512).optional(),
  // Campaign label for the requested-event; a bad value is dropped, never a reason to send no mail.
  source: z.string().regex(LOGIN_LINK_SOURCE_PATTERN).optional().catch(undefined),
});

// Shape guard for "handler not registered" — the only legitimate reason to
// fall back to a single-tenant reply on /auth/tenants or /auth/switch-tenant.
// Every other error (DB down, revoker throws, access denied, …) has to
// propagate — otherwise we'd silently paper over outages.
export function isUnknownHandlerError(e: unknown): boolean {
  if (!(e instanceof NotFoundError)) return false;
  // @cast-boundary error-details — KumikoError.details shape is per-error
  const details = e.details as { entity?: string } | undefined;
  return details?.entity === "handler";
}

export type PendingMfaStep =
  | { kind: "mfa-challenge"; challengeToken: string }
  | { kind: "mfa-setup-required"; preauthSetupToken: string };

export function pendingMfaStepResponse(
  c: Context,
  step: PendingMfaStep,
  landing: { readonly landingPath?: string } = {},
): Response {
  if (step.kind === "mfa-setup-required") {
    return c.json({
      isSuccess: true,
      mfaSetupRequired: true,
      preauthSetupToken: step.preauthSetupToken,
      ...landing,
    });
  }
  return c.json({
    isSuccess: true,
    mfaRequired: true,
    challengeToken: step.challengeToken,
    ...landing,
  });
}

// --- shared route builders for token flows ---------------------------------
// Password-reset, email-verification and signup share the exact same request
// HTTP-shape: parse body → dispatch the request handler → always-200 (no
// enumeration). The handler mints the token AND dispatches the magic-link mail
// via delivery (ctx.notify); the route never sees the token. confirm-route
// validates the token + does the state change → typed failure or 200. Keeping
// the silent-success invariant in one place means changing how the framework
// handles "invalid_body" on a public token endpoint is one edit, not three.

export function registerTokenRequestRoute(opts: {
  api: Hono;
  dispatcher: Dispatcher;
  path: string;
  requestHandler: string;
  // reset/verify/unlock keep the plain RequestTokenBody; signup passes its
  // own schema (adds an optional `handover`, see SignupRequestBody above)
  // so the extra field reaches the handler instead of being parsed away.
  schema?: typeof RequestTokenBody | typeof SignupRequestBody | typeof LoginLinkRequestBody;
}): void {
  const body = opts.schema ?? RequestTokenBody;
  opts.api.post(opts.path, async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = body.safeParse(raw);
    // Malformed body → silent success. A probing client mustn't learn
    // anything from the shape of their input.
    if (!parsed.success) return c.json({ isSuccess: true });

    // The handler dispatches the magic-link mail via delivery before returning.
    // Handler-level failures (misconfiguration, e.g. no RateLimitResolver) stay
    // out of the response so it is uniform for unknown vs. known emails, but
    // they are logged — otherwise the mail silently never goes out. No email in
    // the log line (PII).
    const result = await opts.dispatcher.write(
      opts.requestHandler,
      parsed.data,
      createAnonymousUser(SYSTEM_TENANT_ID),
    );
    // rate_limited is an expected, attacker-triggerable outcome; logging it
    // would flood the sink and bury real misconfiguration errors.
    if (!result.isSuccess && result.error.code !== "rate_limited") {
      log.error("token request handler failed", {
        handler: opts.requestHandler,
        code: result.error.code,
      });
    }

    return c.json({ isSuccess: true });
  });
}

// Shared request-body shape for request-password-reset + request-email-
// verification. Extracted so the two flows stay in sync when the schema
// gains optional fields (locale, deviceId, …).
const RequestTokenBody = z.object({
  email: z.email(),
  returnTo: returnToField,
});

export function readErrorReason(details: unknown): string | undefined {
  return typeof details === "object" &&
    details !== null &&
    "reason" in details &&
    typeof details.reason === "string"
    ? details.reason
    : undefined;
}

// A handler failure answers with the status the route maps its reason to, else
// with the error's own status. Shared so the auth routes cannot drift apart.
export function handlerFailureResponse(
  c: Context,
  error: WriteErrorInfo,
  statusMap: Readonly<Record<string, number>>,
) {
  const reason = readErrorReason(error.details) ?? error.code;
  const status = toContentfulStatus(statusMap[reason] ?? error.httpStatus);
  // c.json (not Response.json) keeps headers middleware set via c.header before next().
  return c.json({ isSuccess: false, error: toClientWriteErrorInfo(error) }, status);
}

// The config carries plain strings; the contract constructor needs the write-handler shape.
export function requireWriteContract<TData>(
  field: string,
  qualifiedName: string,
): WriteContract<unknown, TData> {
  if (!isWriteQualifiedName(qualifiedName)) {
    throw new Error(`createAuthRoutes: ${field} must be a write handler qualified name`);
  }
  return writeContract<unknown, TData>(qualifiedName);
}

export async function runAnonymousWrite<TData>(
  c: Context,
  dispatcher: Dispatcher,
  contract: WriteContract<unknown, TData>,
  body: unknown,
  statusMap: Readonly<Record<string, number>> = {},
): Promise<
  { readonly ok: true; readonly data: TData } | { readonly ok: false; readonly response: Response }
> {
  const result = await dispatcher.write(contract, body, createAnonymousUser(SYSTEM_TENANT_ID));
  if (result.isSuccess) return { ok: true, data: result.data };
  return { ok: false, response: handlerFailureResponse(c, result.error, statusMap) };
}
