// Who a mail speaks for: brand, site link and platform footer, shared by the renderer and the
// page chrome.

import type {
  MailChromeRequest,
  MailChrome as MailPageChrome,
  RendererContext,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { isSystemTenant } from "@cosmicdrift/kumiko-framework/engine";
import { webHost } from "../shared/index.ts";
import { readChromeLogoSrc } from "./chrome-logo.ts";
import {
  readBrandingAccentColor,
  readBrandingLogoUrl,
  readBrandingSiteUrl,
  readBrandingTitle,
  readTenantName,
} from "./document-kit.ts";
import { type MailFooter, type MailFooterResolver, resolvedFooterLink } from "./mail-footer.ts";
import { resolving } from "./mail-render-failure.ts";
import { mailChromeText } from "./mail-strings.ts";

export type MailBrandSuffixResolver = (input: {
  readonly locale: string;
  readonly ctx: RendererContext;
}) => string | null | Promise<string | null>;

export type MailSiteUrlResolver = (input: {
  readonly locale: string;
  readonly ctx: RendererContext;
}) => string | null | Promise<string | null>;

export type MailHtmlRenderOptions = {
  readonly footer?: MailFooterResolver;
  /** Text after the tenant name in the in-code layout's brand row, e.g. "Status". */
  readonly brandSuffix?: MailBrandSuffixResolver;
  /** Site link in the mail band when the tenant's branding has no site URL. */
  readonly siteUrl?: MailSiteUrlResolver;
  /** Brand of the system tenant's mails while no branding is stored for that tenant. */
  readonly platformBrand?: {
    readonly title: string;
    readonly accentColor?: string;
    /** https address of a raster image; mail clients show no data URIs or SVG reliably. */
    readonly logoUrl?: string;
  };
  /** Accent color of every mail and mail page whose brand stores none. */
  readonly defaultAccentColor?: string;
};

export async function resolveMailFooter(
  options: MailHtmlRenderOptions,
  ctx: RendererContext,
  locale: string,
): Promise<MailFooter | null> {
  const { footer } = options;
  if (footer === undefined) return null;
  return resolving("the mail footer resolver failed", () => footer({ locale, ctx }));
}

// The platform brand stands in only for the system tenant's own mails; another tenant never inherits it.
export async function readMailBrand(
  ctx: RendererContext,
  options: MailHtmlRenderOptions,
): Promise<{
  readonly tenantName: string;
  readonly brandColor: string | undefined;
  readonly logoUrl: string | undefined;
}> {
  const platformBrand = isSystemTenant(ctx.tenantId) ? options.platformBrand : undefined;
  const [name, color, logoUrl] = await Promise.all([
    platformBrand === undefined ? readTenantName(ctx) : readBrandingTitle(ctx),
    readBrandingAccentColor(ctx),
    readBrandingLogoUrl(ctx),
  ]);
  return {
    tenantName: name ?? platformBrand?.title ?? "",
    brandColor: color ?? platformBrand?.accentColor ?? options.defaultAccentColor,
    logoUrl: logoUrl ?? platformBrand?.logoUrl,
  };
}

export async function resolveBrandSuffix(
  options: MailHtmlRenderOptions,
  ctx: RendererContext,
  locale: string,
): Promise<string> {
  const { brandSuffix } = options;
  if (brandSuffix === undefined) return "";
  return resolving(
    "the brand suffix resolver failed",
    async () => (await brandSuffix({ locale, ctx })) ?? "",
  );
}

export async function resolveMailSiteUrl(
  options: MailHtmlRenderOptions,
  ctx: RendererContext,
  locale: string,
): Promise<string | undefined> {
  const brandingSiteUrl = await readBrandingSiteUrl(ctx);
  const { siteUrl } = options;
  if (brandingSiteUrl !== undefined || siteUrl === undefined) return brandingSiteUrl;
  return resolving(
    "the site URL resolver failed",
    async () => (await siteUrl({ locale, ctx })) ?? undefined,
  );
}

export async function readMailChrome(
  req: MailChromeRequest,
  ctx: RendererContext,
  options: MailHtmlRenderOptions = {},
): Promise<MailPageChrome> {
  const { locale } = req;
  const [brand, footer, siteUrl, brandSuffix, storedLogoSrc] = await Promise.all([
    readMailBrand(ctx, options),
    resolveMailFooter(options, ctx, locale),
    resolveMailSiteUrl(options, ctx, locale),
    resolveBrandSuffix(options, ctx, locale),
    readChromeLogoSrc(ctx),
  ]);
  const { tenantName, brandColor: accentColor } = brand;
  const logoUrl = storedLogoSrc ?? brand.logoUrl;
  const footerText = footer?.text?.trim() ?? "";
  const imprint = resolvedFooterLink(
    footer?.imprint,
    mailChromeText(locale, "mail.footer.imprint"),
  );
  const privacy = resolvedFooterLink(
    footer?.privacy,
    mailChromeText(locale, "mail.footer.privacy"),
  );
  const safeSiteUrl = siteUrl?.trim();
  return {
    tenantName,
    brandSuffix,
    ...(logoUrl !== undefined && { logoUrl }),
    ...(accentColor !== undefined && { accentColor }),
    ...(safeSiteUrl !== undefined && webHost(safeSiteUrl) !== null && { siteUrl: safeSiteUrl }),
    ...(footerText !== "" && { footerText }),
    ...(imprint !== undefined && { imprint }),
    ...(privacy !== undefined && { privacy }),
  };
}
