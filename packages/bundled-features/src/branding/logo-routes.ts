import { createHash, timingSafeEqual } from "node:crypto";
import {
  binaryBodySignatureRoute,
  type ExtraRouteDefinition,
  ExtraRouteRejection,
  type SignatureExtraRouteDeps,
  signatureRoute,
} from "@cosmicdrift/kumiko-framework/api";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Context } from "hono";
import * as z from "zod";
import { ConfigHandlers } from "../config/index.ts";
import {
  BRANDING_LOGO_DISCARD_QN,
  BRANDING_LOGO_STORE_QN,
  BRANDING_LOGO_WRITE_ROUTE,
  BRANDING_LOGO_WRITE_SECRET_ENV,
  BRANDING_QN,
  BRANDING_TOKENS_QUERY_QN,
  LOGO_MAX_BYTES,
} from "./constants.ts";
import { coerceBranding } from "./keys.ts";
import { isLogoMimeType } from "./logo-format.ts";

// The routes are reachable from the internet, so a short secret would be guessable.
const MIN_WRITE_SECRET_LENGTH = 32;
const MAX_FILE_NAME_LENGTH = 200;
const NO_STORE = { "Cache-Control": "no-store" } as const;
const RATE_LIMIT = { per: "ip", limit: 30, windowSeconds: 60 } as const;
const storedLogoSchema = z.object({ fileRefId: z.uuid() });

const log = createFallbackLogger("branding");

export type BrandingLogoRoutesOptions = {
  /** The tenant whose logo the routes write; an app has exactly one logo tenant. */
  readonly tenantId: TenantId;
};

function digestOf(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

// Both sides are hashed first, so the compared buffers always have equal length.
function bearerMatches(headers: Readonly<Record<string, string>>, secret: string): boolean {
  const presented = /^Bearer (.+)$/.exec(headers["authorization"] ?? "")?.[1];
  return presented !== undefined && timingSafeEqual(digestOf(presented), digestOf(secret));
}

function fileNameOf(c: Context): string {
  const raw = c.req.header("x-file-name");
  if (raw === undefined) return "logo";
  try {
    return decodeURIComponent(raw).slice(0, MAX_FILE_NAME_LENGTH) || "logo";
  } catch {
    return "logo";
  }
}

async function currentLogoFile(deps: SignatureExtraRouteDeps, tenantId: TenantId): Promise<string> {
  return coerceBranding(await deps.systemQuery(BRANDING_TOKENS_QUERY_QN, {}, tenantId)).logoFile;
}

function setLogoFileConfig(deps: SignatureExtraRouteDeps, tenantId: TenantId, value: string) {
  return deps.dispatchSystemWrite({
    handlerQn: ConfigHandlers.set,
    payload: { key: BRANDING_QN.logoFile, value, scope: "tenant" },
    tenantId,
  });
}

// ponytail: the replaced file stays as an orphan (at most 1 MB per logo change); the config key
// accepts any FileRef id of the tenant, so purging it could delete a foreign file. Bind logo
// uploads to an entity if orphans ever matter; that also stops an admin from pointing the public
// logo route at another image file of the tenant. Only a file this route just stored is discarded;
// a failed discard leaves one orphan and the logo change itself stands.
async function discardLogoFile(
  deps: SignatureExtraRouteDeps,
  tenantId: TenantId,
  fileRefId: string,
): Promise<void> {
  const result = await deps.dispatchSystemWrite({
    handlerQn: BRANDING_LOGO_DISCARD_QN,
    payload: { fileRefId },
    tenantId,
  });
  if (!result.isSuccess) log.warn("logo file could not be discarded", { fileRefId });
}

async function putLogo(
  c: Context,
  deps: SignatureExtraRouteDeps,
  tenantId: TenantId,
): Promise<Response> {
  const mimeType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!isLogoMimeType(mimeType)) return c.json({ error: "unsupported_media_type" }, 415, NO_STORE);
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (data.byteLength === 0) return c.json({ error: "empty_body" }, 400, NO_STORE);

  const stored = await deps.dispatchSystemWrite({
    handlerQn: BRANDING_LOGO_STORE_QN,
    payload: { fileName: fileNameOf(c), mimeType, data },
    tenantId,
  });
  if (!stored.isSuccess) {
    const rejected =
      propertyOf(propertyOf(stored.error, "details"), "reason") === FrameworkReasons.fileRejected;
    return rejected
      ? c.json({ error: "file_rejected" }, 422, NO_STORE)
      : c.json({ error: "server_error" }, 500, NO_STORE);
  }
  const { fileRefId } = storedLogoSchema.parse(stored.data);
  const applied = await setLogoFileConfig(deps, tenantId, fileRefId);
  if (!applied.isSuccess) {
    await discardLogoFile(deps, tenantId, fileRefId);
    return c.json({ error: "server_error" }, 500, NO_STORE);
  }
  // A parallel PUT that applied later wins; this file is then the loser and goes away.
  if ((await currentLogoFile(deps, tenantId)) !== fileRefId) {
    await discardLogoFile(deps, tenantId, fileRefId);
    return c.json({ error: "conflict" }, 409, NO_STORE);
  }
  return c.json({ logoFile: fileRefId }, 200, NO_STORE);
}

async function deleteLogo(
  c: Context,
  deps: SignatureExtraRouteDeps,
  tenantId: TenantId,
): Promise<Response> {
  const previous = await currentLogoFile(deps, tenantId);
  if (previous === "") return c.body(null, 204, NO_STORE);
  const cleared = await setLogoFileConfig(deps, tenantId, "");
  if (!cleared.isSuccess) return c.json({ error: "server_error" }, 500, NO_STORE);
  return c.body(null, 204, NO_STORE);
}

// Without BRANDING_LOGO_WRITE_SECRET (at least 32 characters) there are no write routes at all.
// The secret is never logged or echoed.
export function createBrandingLogoRoutes(
  opts: BrandingLogoRoutesOptions,
): readonly ExtraRouteDefinition[] {
  const secret = process.env[BRANDING_LOGO_WRITE_SECRET_ENV];
  if (secret === undefined) return [];
  if (secret.length < MIN_WRITE_SECRET_LENGTH) {
    log.warn(
      `${BRANDING_LOGO_WRITE_SECRET_ENV} is shorter than ${MIN_WRITE_SECRET_LENGTH} characters; logo write routes are disabled`,
    );
    return [];
  }

  const verify = async ({ headers }: { readonly headers: Readonly<Record<string, string>> }) => {
    if (!bearerMatches(headers, secret)) {
      throw new ExtraRouteRejection(401, { error: "invalid_token" });
    }
    return {};
  };

  const put = binaryBodySignatureRoute({
    method: "PUT",
    path: BRANDING_LOGO_WRITE_ROUTE,
    entry: "signature",
    binaryBody: { maxBytes: LOGO_MAX_BYTES },
    rateLimit: RATE_LIMIT,
    verify,
    handler: (c, _verified, deps) => putLogo(c, deps, opts.tenantId),
  });
  const remove = signatureRoute({
    method: "DELETE",
    path: BRANDING_LOGO_WRITE_ROUTE,
    entry: "signature",
    rateLimit: RATE_LIMIT,
    verify,
    handler: (c, _verified, deps) => deleteLogo(c, deps, opts.tenantId),
  });
  return [put, remove];
}
