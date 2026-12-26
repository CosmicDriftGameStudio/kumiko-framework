import { isHexColor } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-types/feature";
import { type MailHtmlRenderOptions, readMailChrome } from "./mail-brand.ts";
import { mailHtmlRender } from "./render.ts";

// renderer-mail-html: plugin for renderer-foundation, renders `kind="mail"`
// requests to subject + email-safe HTML + plain text.
//
// **Caller pattern:** the caller (e.g. delivery's email-channel) selects the plugin
// via `selectRendererPlugin(plugins, "mail")` and calls
// `plugin.render({ kind: "mail", payload: { slug, locale, variables } }, ctx)`.
// The plugin resolves the mail template and its layout itself through
// template-resolver (tenant -> system), so ctx needs `db`, `registry`, `tenantId`
// and optionally `config` for the tenant's currency and branding.
//
// **Layout:** meta.layoutSlug ?? "default", kind "mail-layout". Without a seeded
// layout an in-code structured layout with the tenant branding is used, so mail
// works from day 1.
//
// **Footer:** options.footer returns the platform's imprint, privacy link and
// footer text per tenant and locale. Structured layouts always render it below
// the tenant-editable footer region, so a tenant cannot remove it.

function assertValidPlatformBrand(brand: MailHtmlRenderOptions["platformBrand"]): void {
  if (brand === undefined) return;
  if (brand.title.trim() === "") {
    throw new Error("renderer-mail-html: platformBrand.title must not be empty");
  }
  if (brand.accentColor !== undefined && !isHexColor(brand.accentColor)) {
    throw new Error(
      `renderer-mail-html: platformBrand.accentColor must be a hex color like "#1f5468", got "${brand.accentColor}"`,
    );
  }
  if (brand.logoUrl !== undefined && !isHttpsUrl(brand.logoUrl)) {
    throw new Error(
      `renderer-mail-html: platformBrand.logoUrl must be an https address, got "${brand.logoUrl}"`,
    );
  }
}

function isHttpsUrl(url: string): boolean {
  return URL.canParse(url) && new URL(url).protocol === "https:";
}

export function createRendererMailHtmlFeature(
  options: MailHtmlRenderOptions = {},
): FeatureDefinition {
  assertValidPlatformBrand(options.platformBrand);
  if (options.defaultAccentColor !== undefined && !isHexColor(options.defaultAccentColor)) {
    throw new Error(
      `renderer-mail-html: defaultAccentColor must be a hex color like "#1f5468", got "${options.defaultAccentColor}"`,
    );
  }
  return defineFeature("renderer-mail-html", (r) => {
    r.describe(
      'A `renderer-foundation` plugin that handles `RenderRequest { kind: "mail" }` and returns `{ subject, html, text, previewText? }` suitable for sending via `channel-email`. The mail template (`kind: "mail"`, document HTML, subject in `meta`) resolves through `template-resolver`\'s DB fallback, its body is compiled to Handlebars by template-resolver and rendered with escaping, then placed into an MJML layout (`kind: "mail-layout"`, slug `default` unless `meta.layoutSlug` says otherwise, an in-code structured layout with the tenant branding logo and accent color as last resort) that `mjml()` compiles to email-safe table HTML, with `html-to-text` producing the plain-text alternative. An optional `footer` resolver adds the platform imprint, privacy link and footer text below every structured layout, an optional `brandSuffix` resolver adds a word after the tenant name in the brand row of the in-code layout, and an optional `siteUrl` resolver supplies the site link of the card when the tenant branding has no site URL (without either, the link is left out). An optional `platformBrand` (`title`, hex `accentColor`, https `logoUrl`) brands the system tenant\'s own mails, such as the account deletion confirmation, while no branding is stored for that tenant; other tenants never get its name or logo. An optional hex `defaultAccentColor` colors every mail and mail page whose brand stores no color. The brand row and `data-resource="logo"` images use the branding logo upload, or the branding logo https address when no file is uploaded. Mail meta `headerChip`, `tone` and `footerNote` add a chip beside the brand, the tone of the top line and chip, and a note above the site and unsubscribe links of the card. `readMailChrome` hands the same brand row and footer, resolved for one locale, to pages a recipient opens from a mail, such as the unsubscribe page. Seed an editable system layout with `seedSystemMailLayout(db)`. Requires `renderer-foundation` + `template-resolver`.',
    );
    r.requires({ features: ["renderer-foundation"] });
    r.requires({ features: ["template-resolver"] });

    r.applyExtension({
      name: "renderer",
      entity: "mail-html",
      kinds: ["mail"] as const,
      hasPlatformBrand: options.platformBrand !== undefined,
      render: (req, ctx) => mailHtmlRender(req, ctx, options),
      readMailChrome: (req, ctx) => readMailChrome(req, ctx, options),
    });
  });
}
