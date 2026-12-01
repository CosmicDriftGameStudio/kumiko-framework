import { type CachePolicy, cachedResponse, etagMatches } from "@cosmicdrift/kumiko-framework/api";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { RateLimitError } from "@cosmicdrift/kumiko-framework/errors";
import {
  BRANDING_FEATURE,
  BRANDING_LOGO_CONTENT_QN,
  BRANDING_TOKENS_QUERY_QN,
} from "./constants.ts";
import { logoContentQuery, logoContentResultSchema } from "./handlers/logo-content.query.ts";
import { logoDiscardWrite } from "./handlers/logo-discard.write.ts";
import { logoStoreWrite } from "./handlers/logo-store.write.ts";
import { createBrandingTokensQuery } from "./handlers/tokens.query.ts";
import { BRANDING_KEYS, CUSTOM_CSS_KEY, coerceBranding } from "./keys.ts";
import { createBrandingSettingsScreen } from "./screens/branding-settings-screen.ts";
import { BRANDING_I18N } from "./web/i18n.ts";

export type BrandingOptions = {
  /** Enables the per-tenant custom CSS capability (raw, untrusted): a
   *  `custom-css` config key + a CSS field in the branding editor +
   *  render emission as a scoped, allowlist-sanitized `<style data-tenant-css>`.
   *  Default **false** (fail-closed — opt-in for untrusted tenant input). Even
   *  when true, emission is additionally gated per tenant by the
   *  `branding-css` toggle (createBrandingCssFeature) once a
   *  feature-toggles/tier-engine runtime is wired. The render-time sanitizer
   *  (page-render/css-sanitize) is the safety boundary. */
  readonly allowCustomCss?: boolean;
};

// branding — tenant branding tokens as their own feature, so mail and PDF
// renderers and the document designer get them without mounting public pages.
export function createBrandingFeature(opts: BrandingOptions = {}): FeatureDefinition {
  const allowCustomCss = opts.allowCustomCss ?? false;

  return defineFeature(BRANDING_FEATURE, (r) => {
    r.describe(
      "Tenant branding tokens (title, description, site URL, accent colour, logo, layout preset, optional custom CSS) read by managed pages, mail and PDF renderers and the document designer; set via config:write:set on branding:config:*, read via branding:query:tokens. Keys are write-validated (hex colour, https URLs, FileRef id) and readable anonymously so public pages can render them; a configEdit self-service screen (`branding:screen:branding-settings`) edits them. Raw custom CSS exists only when the app passes allowCustomCss and is additionally gated per tenant by the branding-css toggle. Requires `config`. A public `GET /branding/logo` (tenant from the host, png, jpeg or webp, revalidating cache) serves the file in `branding:config:logo-file`; `createBrandingLogoRoutes({ tenantId })` adds `PUT` and `DELETE /branding/logo-write` for it, guarded by a bearer secret from `BRANDING_LOGO_WRITE_SECRET` (at least 32 characters; without it the write routes do not exist), and the client exports `BrandingLogoTile` and `brandingAuthShell`.",
    );
    r.uiHints({
      displayLabel: "Branding",
      category: "content",
      recommended: false,
    });
    r.requires({ features: ["config"] });

    // The raw-CSS key is added only when allowCustomCss (fail-closed: no
    // key/editor when the capability is off).
    r.config({ keys: allowCustomCss ? { ...BRANDING_KEYS, ...CUSTOM_CSS_KEY } : BRANDING_KEYS });

    const queries = { tokens: r.queryHandler(createBrandingTokensQuery({ allowCustomCss })) };
    r.queryHandler(logoContentQuery);
    r.writeHandler(logoStoreWrite);
    r.writeHandler(logoDiscardWrite);
    r.httpRoute({
      method: "GET",
      // A string literal, not BRANDING_LOGO_ROUTE: the few-shot corpus extractor rejects a computed path.
      path: "/branding/logo",
      anonymous: true,
      rateLimit: { per: "ip", limit: 120, windowSeconds: 60 },
      handler: async (c, { systemQuery, hostTenantId }) => {
        const tenantId = await hostTenantId();
        if (tenantId === null) return c.text("not found", 404);
        try {
          const { logoFile } = coerceBranding(
            await systemQuery(BRANDING_TOKENS_QUERY_QN, {}, tenantId),
          );
          if (logoFile === "") return c.text("not found", 404);
          const etag = `"${logoFile}"`;
          const cache: CachePolicy =
            new URL(c.req.url).searchParams.get("v") === logoFile
              ? { kind: "immutable" }
              : { kind: "revalidate", maxAgeSeconds: 60 };
          const headers = { vary: "Host", "x-content-type-options": "nosniff" };
          // Also on revalidation: a 304 for an id whose file is no logo would confirm that
          // the key points at something.
          const logo = logoContentResultSchema.parse(
            await systemQuery(BRANDING_LOGO_CONTENT_QN, {}, tenantId),
          );
          if (logo === null) return c.text("not found", 404);
          if (etagMatches(c.req.header("if-none-match") ?? null, etag)) {
            return cachedResponse(c.req.raw, { body: null, etag, cache, headers });
          }
          return cachedResponse(c.req.raw, {
            body: Buffer.from(logo.dataBase64, "base64"),
            etag,
            cache,
            headers: { ...headers, "content-type": logo.mimeType },
          });
        } catch (err) {
          if (err instanceof RateLimitError) return c.text("rate limited", 429);
          throw err;
        }
      },
    });
    r.screen(createBrandingSettingsScreen({ allowCustomCss }));
    r.translations({ keys: BRANDING_I18N });

    return { queries };
  });
}
