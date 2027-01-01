export { DEFAULT_MAIL_LAYOUT_MJML } from "./default-layout.ts";
export {
  collectRegionResourceKeys,
  compileDocumentSource,
  createDocumentHandlebars,
  type DocumentFormat,
  mergeResourceFileRefs,
  readBrandingAccentColor,
  readCompanyName,
  readDocumentFormat,
  readTenantName,
  resolveResourceFileRefs,
} from "./document-kit.ts";
export { createRendererMailHtmlFeature } from "./feature.ts";
export {
  type MailBrandSuffixResolver,
  type MailHtmlRenderOptions,
  type MailSiteUrlResolver,
  readMailChrome,
} from "./mail-brand.ts";
export type { MailFooter, MailFooterLink, MailFooterResolver } from "./mail-footer.ts";
export { MAIL_CHROME_EN } from "./mail-strings.ts";
export { mailHtmlRender } from "./render.ts";
