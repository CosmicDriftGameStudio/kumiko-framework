export {
  BRANDING_FEATURE,
  BRANDING_LOGO_ROUTE,
  BRANDING_TOKENS_QUERY_QN,
} from "./web/constants.ts";
export const BRANDING_CSS_FEATURE = "branding-css" as const;
export const LAYOUT_PRESETS = ["minimal", "centered", "wide"] as const;

export const BRANDING_QN = {
  title: "branding:config:title",
  description: "branding:config:description",
  siteUrl: "branding:config:site-url",
  accentColor: "branding:config:accent-color",
  logoUrl: "branding:config:logo-url",
  logoFile: "branding:config:logo-file",
  layoutPreset: "branding:config:layout-preset",
  customCss: "branding:config:custom-css",
} as const;

// Keys under which managed-pages stored tenant branding before it moved into
// this feature. Stored rows stay under these names after the move; the new keys
// fall back to them when they have no row of their own.
export const LEGACY_BRANDING_QN = {
  title: "managed-pages:config:branding-title",
  description: "managed-pages:config:branding-description",
  siteUrl: "managed-pages:config:branding-site-url",
  accentColor: "managed-pages:config:branding-accent-color",
  logoUrl: "managed-pages:config:branding-logo-url",
  logoFile: "managed-pages:config:branding-logo-file",
  layoutPreset: "managed-pages:config:branding-layout-preset",
  customCss: "managed-pages:config:branding-custom-css",
} as const;

export const BRANDING_SETTINGS_SCREEN_QN = "branding:screen:branding-settings" as const;

// How logo-store marks the FileRef of a logo that came in through the write route.
export const BRANDING_LOGO_FILE_TYPE = "branding-logo" as const;
export const BRANDING_LOGO_FILE_ID = "logo" as const;
export const BRANDING_LOGO_FILE_FIELD = "logo" as const;

export const BRANDING_LOGO_CONTENT_QN = "branding:query:logo-content" as const;
export const BRANDING_LOGO_STORE_QN = "branding:write:logo-store" as const;
export const BRANDING_LOGO_DISCARD_QN = "branding:write:logo-discard" as const;
// A different path than the anonymous GET route, so the two route kinds never share one.
export const BRANDING_LOGO_WRITE_ROUTE = "/branding/logo-write" as const;
export const BRANDING_LOGO_WRITE_SECRET_ENV = "BRANDING_LOGO_WRITE_SECRET" as const;
export const LOGO_MAX_BYTES = 1_048_576;
// No SVG: a stored SVG served from the app origin would be stored XSS.
export const LOGO_ACCEPTED_MIME = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoMimeType = (typeof LOGO_ACCEPTED_MIME)[number];
