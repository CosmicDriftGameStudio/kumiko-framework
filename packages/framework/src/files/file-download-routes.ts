import type { Context, Hono } from "hono";
import { getUser } from "../api/auth-middleware.ts";
import { requestContext } from "../api/request-context.ts";
import {
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "../crypto/index.ts";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../db/row-level-security-scope.ts";
import { createDerivativesContext, resolveRenderer } from "../derivatives/derivatives-context.ts";
import { resolveFieldVariant } from "../derivatives/index.ts";
import { parseByteRange, sliceByteStream } from "./byte-range.ts";
import { buildContentDispositionHeader } from "./content-disposition.ts";
import { deletedFileRights, loadDeletedFileRow } from "./deleted-file-access.ts";
import { createFileContext } from "./file-handle.ts";
import { fileRefEntity } from "./file-ref-entity.ts";
import { type FileAccess, fileRefOfRow, notFound, type ReadableFile } from "./file-route-access.ts";
import type { FileRef } from "./file-route-contract.ts";
import { foreignTenantFileReadDb } from "./foreign-tenant-file-read.ts";
import { resolveServedContentType, SNIFF_PREFIX_BYTE_COUNT } from "./mime-sniffing.ts";
import { readStreamWithPrefix } from "./read-stream-with-prefix.ts";
import { neutralFileNameForMimeType } from "./resolve-content-type.ts";
import type { FileStorageProvider } from "./types.ts";

// 15 minutes — long enough for a download to start, short enough that a
// leaked URL (e.g. from a browser history screenshot) isn't a long-lived
// credential (see "Signed-URL default expiry" in core-files.md).
const SIGNED_URL_DEFAULT_EXPIRY_SECONDS = 15 * 60;

const piiSubjectFields = () => collectPiiSubjectFields(fileRefEntity);

// loadFileForTenant is a raw selectMany — unlike executor.detail() (used by
// /meta), it never decrypts. Decrypting via detail() here would add its
// getStreamVersion overhead to these binary-serving hot
// paths, so this calls the same PII cipher directly on the already-
// fetched row: one KMS key fetch instead of detail()'s full read path.
async function resolveFileName(fileRef: FileRef): Promise<string> {
  if (!isPiiCiphertext(fileRef.fileName)) return fileRef.fileName;
  const kms = configuredPiiSubjectKms();
  // skip: the framework has no logger at this route layer and the file bytes are
  // still served; the "download" fallback only hides the stored ciphertext name.
  if (!kms) {
    return "download";
  }
  try {
    const decrypted = await decryptPiiFieldValues(
      { fileName: fileRef.fileName },
      piiSubjectFields(),
      kms,
      { requestId: requestContext.get()?.requestId ?? "file-routes" },
    );
    const name = decrypted["fileName"];
    // decryptPiiFieldValues returns the row untouched when fileName isn't
    // annotated as PII (annotation drift), so ciphertext/erased sentinel
    // can still be here and must never reach a header.
    if (typeof name !== "string" || isPiiCiphertext(name) || name === PII_ERASED_SENTINEL) {
      return "download";
    }
    return name;
  } catch {
    // skip: broken crypto metadata (malformed ciphertext, auth failure, missing key)
    // must not make intact bytes unreachable; the route layer has no logger.
    return "download";
  }
}

async function readRangeBody(
  storageProvider: FileStorageProvider,
  storageKey: string,
  body: ReadableStream<Uint8Array>,
  { start, end }: { readonly start: number; readonly end: number },
): Promise<ReadableStream<Uint8Array>> {
  if (storageProvider.readsByteRanges !== true) return sliceByteStream(body, start, end);
  await body.cancel();
  const ranged = await readStreamWithPrefix(
    storageProvider.readStream(storageKey, { start, end }),
    0,
  );
  return ranged.body;
}

async function streamFileRef(
  { options }: FileAccess,
  fileRef: FileRef,
  rangeHeader: string | undefined,
  extraHeaders: Readonly<Record<string, string>> = {},
): Promise<Response> {
  const storageProvider = await options.resolveProvider(fileRef.tenantId);
  const range = parseByteRange(rangeHeader, fileRef.size);
  if (range.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: {
        ...extraHeaders,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${fileRef.size}`,
      },
    });
  }
  // Ranged requests sniff from a separate prefix read so the provider never streams the bytes
  // before `range.start`; an empty object has no valid range to ask for.
  const sniffRange =
    range.kind === "full" || fileRef.size === 0 || storageProvider.readsByteRanges !== true
      ? undefined
      : { start: 0, end: Math.min(SNIFF_PREFIX_BYTE_COUNT, fileRef.size) - 1 };
  const { prefix, body } = await readStreamWithPrefix(
    storageProvider.readStream(fileRef.storageKey, sniffRange),
    SNIFF_PREFIX_BYTE_COUNT,
  );
  // The stored mimeType is client-declared (file.type off the upload) and
  // never verified against the bytes — serving it as-is would let a
  // client label real HTML/SVG as e.g. image/png to slip active content
  // out under a trusted-looking Content-Type. Sniff the leading bytes
  // instead; anything that isn't a known-safe binary signature
  // (including svg/html, which have none) goes out as application/octet-stream.
  const contentType = resolveServedContentType(prefix, fileRef.mimeType);
  const baseHeaders = {
    "Content-Type": contentType,
    "Content-Disposition": buildContentDispositionHeader(await resolveFileName(fileRef)),
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  if (range.kind === "partial") {
    const rangeBody = await readRangeBody(storageProvider, fileRef.storageKey, body, range);
    return new Response(rangeBody, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${range.start}-${range.end}/${fileRef.size}`,
        "Content-Length": String(range.end - range.start + 1),
      },
    });
  }
  return new Response(body, {
    headers: { ...baseHeaders, "Content-Length": String(fileRef.size) },
  });
}

// The issuing handler checked access; the signed, tenant-bound token is the only credential here.
function mountDownloadLinkRoute(api: Hono, access: FileAccess): void {
  const { options } = access;
  const { downloadLinkSigner } = options;
  // skip: without a signer the route is not mounted
  if (!downloadLinkSigner) return;
  api.get("/files/link/:token", async (c) => {
    const link = downloadLinkSigner.verify(
      c.req.param("token"),
      options.clock?.now() ?? Temporal.Now.instant(),
    );
    if (link === undefined) return notFound(c);
    return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(link.tenantId), async () => {
      const fileRef = await access.loadFileForTenant(link.fileRefId, link.tenantId);
      if (!fileRef) return notFound(c);
      return streamFileRef(access, fileRef, c.req.header("Range"), {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      });
    });
  });
}

// Its own route, so every other way to a file keeps refusing deleted rows.
function mountDeletedFileRoute(api: Hono, access: FileAccess): void {
  const { registry, canReadRecord, canWriteRecord, accessGuard } = access.options;
  // skip: without record checks nobody can be shown to have a right on a deleted file
  if (!registry || !canReadRecord || !canWriteRecord) return;
  api.get("/files/:id/deleted", async (c) => {
    const user = getUser(c);
    const db = access.tenantDbFor(user.tenantId);
    const row = await loadDeletedFileRow(db, c.req.param("id"), user.tenantId);
    const rights =
      row &&
      (await deletedFileRights(
        { registry, db, canReadRecord, canWriteRecord, accessGuard },
        row,
        user,
      ));
    if (!row || !rights) return notFound(c);
    return streamFileRef(access, fileRefOfRow(row), c.req.header("Range"), {
      "Cache-Control": "no-store",
    });
  });
}

async function renderVariant(
  c: Context,
  { options }: FileAccess,
  { fileRef, foreign }: ReadableFile,
  id: string,
  name: string,
): Promise<Response> {
  // An unknown name and a denied file answer alike, so the route never
  // confirms what exists.
  const registry = options.registry;
  const spec = registry
    ? resolveFieldVariant(registry, fileRef.entityType, fileRef.fieldName, name)
    : undefined;
  if (!registry || !spec) return notFound(c);

  // The file's mimeType comes from the upload (`file.type`) — validateFile
  // only checks it against the field's `accept` when the field declares
  // one, so a field without `accept` lets a client upload anything and
  // then request /variant/*. Without this check, derivatives.variant()
  // throws for an unsupported source mimeType — an uncaught 500 whose
  // message lists every registered renderer's extension name.
  if (!resolveRenderer(registry, fileRef.mimeType)) {
    return c.json({ error: "unsupported_media_type" }, 415);
  }

  // Built per request: createFileContext caches the resolved provider, so
  // one shared across requests would serve tenant A's store to tenant B.
  let tenantProvider: Promise<FileStorageProvider> | undefined;
  const resolveTenantProvider = () => {
    tenantProvider ??= options.resolveProvider(fileRef.tenantId);
    return tenantProvider;
  };
  const files = createFileContext(resolveTenantProvider, fileRef.tenantId);
  const derivatives = createDerivativesContext({
    files,
    registry,
    db: foreign ? foreignTenantFileReadDb(options.db) : options.db,
    tenantId: fileRef.tenantId,
  });
  const result = await derivatives.variant(id, spec, name);
  const { body } = await readStreamWithPrefix(
    (await resolveTenantProvider()).readStream(result.storageKey),
    1,
  );
  // No Content-Length/Content-Disposition: fileRef.size is the ORIGINAL's
  // size, and a variant is rendered for display, not for download.
  // storageKey embeds specHash(spec), so the URL is content-stable until
  // the spec changes — safe to cache. "private" because the response sits
  // behind the tenant + guard gate above, not a shared CDN-cacheable asset.
  return new Response(body, {
    headers: {
      "Content-Type": result.mimeType,
      "Cache-Control": "private, max-age=31536000, immutable",
      // Explicit here, not left to the app-wide security-headers default, so the route stays safe standalone.
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Returns a short-lived provider URL so the client can download directly (offloads bandwidth from
// the API, enables browser caching). JSON { url, expiresAt } rather than a 302: redirects break
// browser `fetch()` on cross-origin URLs and hide the expiry from the caller. 501 when the wired
// provider doesn't support signed URLs (filesystem dev providers); clients fall back to streaming.
function mountDownloadUrlRoute(api: Hono, access: FileAccess): void {
  const { options } = access;
  const fileNameIsPersonal = piiSubjectFields().includes("fileName");
  api.get("/files/:id/download-url", async (c) => {
    const user = getUser(c);
    const readable = await access.loadAllowed(access.loadReadableFile, c.req.param("id"), user);
    if (!readable) return notFound(c);
    const { fileRef } = readable;

    // Resolve after access-check: tenant-scoped provider, and capability
    // disclosure (501) stays behind the auth+guard gate.
    const storageProvider = await options.resolveProvider(fileRef.tenantId);
    if (!storageProvider.getSignedUrl) {
      return c.json(
        {
          error:
            "signed_urls_not_supported: this provider does not support signed URLs — use GET /files/:id to stream",
        },
        501,
      );
    }

    const expiresInSeconds = SIGNED_URL_DEFAULT_EXPIRY_SECONDS;
    const url = await storageProvider.getSignedUrl(fileRef.storageKey, expiresInSeconds, {
      // Hint the provider to set Content-Disposition so the browser prompts
      // with a readable filename instead of the UUID-based storage key.
      // Sanitised via buildContentDispositionHeader — the same attacker-
      // controlled fileName reaches the provider's presigned response.
      // A personal fileName never goes into the URL: the signed query string
      // lands in storage access logs and proxies and outlives a crypto-shred.
      // The streaming route keeps the real name in a response header only.
      contentDisposition: buildContentDispositionHeader(
        fileNameIsPersonal
          ? neutralFileNameForMimeType(fileRef.mimeType)
          : await resolveFileName(fileRef),
      ),
    });
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
    return c.json({ url, expiresAt });
  });
}

// Byte-serving routes. Authorization stack for each:
//   1. tenantId must match (hard isolation); the one crossing is a SystemAdmin reading a SYSTEM_TENANT_ID file.
//   2. The configured FileAccessGuard decides read access. Default: unattached → allow; attached →
//      uploader, privileged role or a reader of the record. Apps override via options.accessGuard.
export function mountDownloadRoutes(api: Hono, access: FileAccess): void {
  mountDownloadLinkRoute(api, access);
  mountDeletedFileRoute(api, access);
  api.get("/files/:id", async (c) => {
    const user = getUser(c);
    const readable = await access.loadAllowed(access.loadReadableFile, c.req.param("id"), user);
    if (!readable) return notFound(c);
    return streamFileRef(access, readable.fileRef, c.req.header("Range"));
  });
  // Same tenant + guard gate as the download; the original stays reachable only through that route.
  // The public, anonymous counterpart is a separate cut and does not go through createFileRoutes.
  api.get("/files/:id/variant/:name", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const name = c.req.param("name");
    const readable = await access.loadAllowed(access.loadOwnOrForeignFile, id, user);
    if (!readable) return notFound(c);
    return renderVariant(c, access, readable, id, name);
  });
  mountDownloadUrlRoute(api, access);
}
