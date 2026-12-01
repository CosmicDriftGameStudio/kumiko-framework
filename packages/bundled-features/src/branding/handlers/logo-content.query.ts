import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  FileRefTooLargeError,
  fileContextForTenant,
  readFileRefContent,
} from "../../file-foundation/index.ts";
import { LOGO_ACCEPTED_MIME, LOGO_MAX_BYTES } from "../constants.ts";
import { readBrandingWithLegacyFallback } from "../legacy-fallback.ts";
import { sniffLogoMimeType } from "../logo-format.ts";
import { isServableBrandingLogoFile } from "../logo-origin.ts";

export const logoContentResultSchema = z
  .object({
    dataBase64: z.string(),
    mimeType: z.enum(LOGO_ACCEPTED_MIME),
    revision: z.string(),
  })
  .nullable();

export type LogoContentResult = NonNullable<z.infer<typeof logoContentResultSchema>>;

// systemQuery dispatches as an anonymous user, so a system-only role would never pass for the
// public route. The logo is public branding like the tokens query: over /api the tenant comes
// from the caller's anonymousAccess resolution, never from the payload.
export const logoContentQuery = defineQueryHandler({
  name: "logo-content",
  schema: z.object({}),
  access: { roles: access.anonymous, anySignedIn: true },
  rateLimit: { per: "ip+handler", limit: 120, windowSeconds: 60 },
  agent: { expose: false },
  description:
    "Reads the tenant's logo file for the public logo route: the bytes as base64 plus the type decided from the bytes; null when no logo is set or the stored file is not a png, jpeg or webp image.",
  handler: async (query, ctx): Promise<LogoContentResult | null> => {
    const { logoFile } = await readBrandingWithLegacyFallback(ctx);
    if (logoFile === "") return null;
    const tenantId = query.user.tenantId;
    // The legacy key is not validated at all and values stored before the marker exist, so the
    // origin is checked where the bytes leave to the public.
    if (!(await isServableBrandingLogoFile(ctx.db, tenantId, logoFile))) return null;
    let file: Awaited<ReturnType<typeof readFileRefContent>>;
    try {
      file = await readFileRefContent({
        db: ctx.db,
        filesForTenant: (tid) => fileContextForTenant(ctx, tenantId, tid),
        fileRefId: logoFile,
        allowedTenantIds: [tenantId],
        maxBytes: LOGO_MAX_BYTES,
      });
    } catch (cause) {
      if (cause instanceof FileRefTooLargeError) return null;
      throw cause;
    }
    if (file === null) return null;
    const mimeType = sniffLogoMimeType(file.content);
    if (mimeType === null) return null;
    return {
      dataBase64: Buffer.from(file.content).toString("base64"),
      mimeType,
      revision: logoFile,
    };
  },
});
