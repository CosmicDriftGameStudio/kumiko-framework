import { Hono } from "hono";
import { getUser } from "../api/auth-middleware.ts";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../db/row-level-security-scope.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";
import { getFileRefExecutor } from "./create-file-ref.ts";
import { mountDownloadRoutes } from "./file-download-routes.ts";
import { mountBatchMetaRoute, mountMetaRoute } from "./file-meta-routes.ts";
import { createFileAccess, type FileAccess, notFound } from "./file-route-access.ts";
import { type FileRoutesOptions, fileFailureResponseFor } from "./file-route-contract.ts";
import { mountUploadRoute } from "./file-upload-route.ts";
import { parseMaxSize } from "./types.ts";

export * from "./file-route-contract.ts";
export { ANONYMOUS_UPLOADS_PER_WINDOW, resolveMaxUploadBodyBytes } from "./file-upload-route.ts";

// Upload-route policy carried by createFilesFeature(opts?) — read from the
// feature's exports so callers apply it without a parallel options surface.
type FeatureRouteOptions = Pick<
  FileRoutesOptions,
  "accessGuard" | "privilegedRoles" | "unclaimedUploadReaders" | "maxUploadSize" | "uploadCheck"
>;

export function readFilesRouteOptions(registry: Registry): FeatureRouteOptions {
  const exp = registry.features.get("files")?.exports;
  if (exp && typeof exp === "object" && "routeOptions" in exp) {
    const ro = exp.routeOptions;
    if (ro && typeof ro === "object") {
      // @cast-boundary feature-exports — typeof-checked read-back from untyped feature.exports
      return ro as FeatureRouteOptions;
    }
  }
  return {};
}

// Explicitly configured global upload limit in bytes; undefined when createFilesFeature set none.
export function configuredMaxUploadBytes(registry: Registry): number | undefined {
  const configured = readFilesRouteOptions(registry).maxUploadSize;
  return configured === undefined ? undefined : parseMaxSize(configured);
}

// Same guard as the reads, "delete" operation. Apps can differentiate read vs delete in their
// custom guard (e.g. only uploaders delete).
function mountDeleteRoute(api: Hono, access: FileAccess): void {
  const executor = getFileRefExecutor();
  api.delete("/files/:id", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const fileRef = await access.loadFileForTenant(id, user.tenantId);
    if (!fileRef) return notFound(c);

    const decision = await access.guard({ fileRef, user, operation: "delete" });
    if (decision === "deny") return notFound(c);

    // Delete via the standard entity executor: emits fileRef.deleted and
    // applies it in one tx. fileRef is softDelete → the row is flagged
    // isDeleted=true (reads filter it out) and stays recoverable; the binary
    // is intentionally KEPT so a restore can bring the file back. Hard
    // erasure of row + binary is the job of the forget-flow (Art. 17) and the
    // generic data-retention cleanup — same lifecycle as any soft-delete
    // entity, not a files-specific path.
    const result = await executor.delete({ id }, user, access.tenantDbFor(user.tenantId));
    if (!result.isSuccess) {
      // NotFound (race between guard and executor) reuses the 404-masking
      // pattern from the access-deny path above. Everything else (version
      // conflict 409, ownership 403, validation 422, internal 500) gets the
      // real status off the error so callers can distinguish recoverable
      // from terminal — a blanket 404 here had obscured exactly that.
      const { status, code } = fileFailureResponseFor(result.error);
      return c.json({ error: code }, status);
    }
    return c.json({ ok: true });
  });
}

export function createFileRoutes(options: FileRoutesOptions): Hono {
  const access = createFileAccess(options);
  const api = new Hono();
  // These routes read the file table on the root connection, outside the dispatcher, so the caller's tenant scope is opened here.
  api.use("*", async (c, next) => {
    const user: SessionUser | undefined = getUser(c);
    if (user === undefined) return next();
    return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(user.tenantId), next);
  });
  // Registration order is matching order: /files/meta and /files/link/:token precede /files/:id*.
  mountUploadRoute(api, access);
  mountBatchMetaRoute(api, access);
  mountDownloadRoutes(api, access);
  mountDeleteRoute(api, access);
  mountMetaRoute(api, access);
  return api;
}
