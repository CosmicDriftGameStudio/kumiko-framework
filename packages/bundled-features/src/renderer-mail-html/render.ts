// renderer-mail-html pipeline for kind "mail":
//   1. Resolve the mail template (tenant -> system) and its layout
//      (meta.layoutSlug ?? "default", kind mail-layout, fallback to an in-code
//      structured layout with the branding logo or tenant name as header).
//   2. compileDocumentBodyToHandlebars turns the sanitized document body into
//      Handlebars source; every author brace is neutralized there, so the only
//      expressions are the ones template-resolver wrote.
//   3. The body renders with HTML escaping on. The result is handed to the
//      layout as data (`{{{content}}}`), never concatenated into layout source.
//   4. mjml -> email HTML, html-to-text -> plain-text alternative.
// Handlebars runs in an isolated instance with a fixed helper set.

import {
  type InlineAttachmentRef,
  MAIL_FOOTER_NOTE_VARIABLE,
  type MailAttachmentRef,
  type MailChromeRequest,
  type MailDraft,
  type MailFooterNote,
  type MailChrome as MailPageChrome,
  type RendererContext,
  RendererError,
  type RenderRequest,
  type RenderResponse,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  collectDocumentResourceKeys,
  compileDocumentBodyToHandlebars,
  createTemplateResolverApi,
  fileAttachmentsOf,
  imageLinksOf,
  isMailTemplateMeta,
  isSystemOnlyTemplate,
  type MailLayoutAppearance,
  type MailTemplateMeta,
  mailLayoutAppearance,
  parseTemplateMeta,
  pdfAttachmentLinksOf,
  readLayoutRegions,
  resolveTemplateVariables,
  revalidateStoredTemplateBody,
  sanitizeDocumentHtml,
  TemplateNotFoundError,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  isSystemTenant,
  SYSTEM_TENANT_ID,
  type TemplateVariables,
} from "@cosmicdrift/kumiko-framework/engine";
import { convert as htmlToText } from "html-to-text";
import mjml2html from "mjml";
import * as z from "zod";
import { webHost } from "../shared/index.ts";
import { readChromeLogoSrc } from "./chrome-logo.ts";
import {
  compileDocumentSource,
  createDocumentHandlebars,
  describeError,
  LOGO_RESOURCE_KEY,
  mergeResourceFileRefs,
  readBrandingAccentColor,
  readBrandingLogoUrl,
  readBrandingSiteUrl,
  readBrandingTitle,
  readDocumentFormat,
  readTenantName,
  resolveResourceFileRefs,
  withTextLineBreaks,
} from "./document-kit.ts";
import {
  buildRenderedPdfAttachments,
  combineMailAttachments,
  mergeInheritedAttachments,
} from "./mail-attachments.ts";
import {
  brandHeaderHtml,
  DEFAULT_ACCENT_COLOR,
  readMailTone,
  type ToneColors,
  toneColors,
} from "./mail-chrome.ts";
import {
  buildMailBandLinksHtml,
  buildMailFooterHtml,
  layoutLinksToPlaceholder,
  type MailFooter,
  type MailFooterResolver,
  resolvedFooterLink,
  safeFooterUrl,
} from "./mail-footer.ts";
import {
  inCodeLayout,
  type ResolvedLayout,
  resolveLayoutFileRefs,
  resolveMailLayout,
} from "./mail-layout.ts";
import { mailChromeText } from "./mail-strings.ts";
import {
  MAIL_IMAGE_MAX_WIDTH_PX,
  renderStructuredLayoutMjml,
  type StructuredLayoutInput,
} from "./structured-layout.ts";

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
  readonly platformBrand?: { readonly title: string; readonly accentColor?: string };
};

const LINE_BREAKS = /[\r\n]+/g;
const PLAIN_REFERENCE = /\{\{\s*([\w.]+)\s*\}\}/g;
// richText becomes plain text: meta lines render unescaped into subject and layout rows.
const META_FORMAT_HELPER_BY_TYPE: Readonly<Record<string, string>> = {
  money: "money",
  date: "date",
  percent: "percent",
  richText: "richTextPlain",
};

function renderFailure(what: string, e: unknown): RendererError {
  return new RendererError(`renderer-mail-html: ${what} — ${describeError(e)}`, "other");
}

function rendering<T>(what: string, work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw renderFailure(what, e);
  }
}

async function resolving<T>(what: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw renderFailure(what, e);
  }
}

function mailResourceSrc(
  resourceFileRefs: ReadonlyMap<string, string>,
  brandingLogoUrl: string | undefined,
): (key: string) => string | undefined {
  return (key) =>
    resourceFileRefs.has(key)
      ? `cid:${key}`
      : key === LOGO_RESOURCE_KEY
        ? brandingLogoUrl
        : undefined;
}

async function findStoredMailTemplate(
  tplApi: ReturnType<typeof createTemplateResolverApi>,
  ctx: RendererContext,
  slug: string,
  locale: string,
): Promise<TemplateResource | null> {
  try {
    const tenantId = isSystemOnlyTemplate(ctx.registry, slug, "mail")
      ? SYSTEM_TENANT_ID
      : ctx.tenantId;
    const found = await tplApi.resolveTemplate({ tenantId, slug, kind: "mail", locale });
    return (
      revalidateStoredTemplateBody(found) ??
      (await tplApi.resolveTemplate({ tenantId: SYSTEM_TENANT_ID, slug, kind: "mail", locale }))
    );
  } catch (e) {
    if (e instanceof TemplateNotFoundError) return null;
    throw renderFailure("template resolution failed", e);
  }
}

// The draft comes from a caller outside the write pipeline, so it passes the document
// sanitizer and the meta check again instead of being trusted as already gated.
function applyMailDraft(
  stored: TemplateResource | null,
  draft: MailDraft,
  slug: string,
  locale: string,
): TemplateResource {
  const sanitized = sanitizeDocumentHtml(draft.content);
  if (!sanitized.ok) {
    throw new RendererError(
      `renderer-mail-html: draft of "${slug}" violates the document rules (${sanitized.violations.map((v) => v.code).join(", ")})`,
      "invalid_payload",
    );
  }
  const parsedMeta = parseTemplateMeta("mail", draft.meta);
  if (!parsedMeta.ok || !isMailTemplateMeta(parsedMeta.meta)) {
    throw new RendererError(
      `renderer-mail-html: draft of "${slug}" has no valid mail meta`,
      "invalid_payload",
    );
  }
  const base: TemplateResource = stored ?? {
    id: "",
    version: 0,
    tenantId: "",
    slug,
    kind: "mail",
    locale,
    title: null,
    folder: null,
    content: "",
    contentFormat: "html",
    variableSchema: {},
    linkedResources: {},
    meta: null,
    scope: "tenant",
    parentTemplateId: null,
    status: "draft",
    modifiedAt: null,
  };
  return {
    ...base,
    content: sanitized.html,
    contentFormat: "html",
    meta: parsedMeta.meta,
    variableSchema: { ...(draft.variableSchema ?? base.variableSchema) },
    ...(draft.linkedResources !== undefined && {
      linkedResources: imageLinksOf(draft.linkedResources),
      fileAttachments: fileAttachmentsOf(draft.linkedResources),
      pdfAttachmentLinks: pdfAttachmentLinksOf(draft.linkedResources),
    }),
  };
}

async function resolveMailTemplate(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  slug: string,
  locale: string,
  draft: MailDraft | undefined,
): Promise<{ readonly template: TemplateResource; readonly meta: MailTemplateMeta }> {
  const stored = await findStoredMailTemplate(tplApi, ctx, slug, locale);
  const template = draft === undefined ? stored : applyMailDraft(stored, draft, slug, locale);
  if (template === null) {
    throw new RendererError(
      `renderer-mail-html: no mail template "${slug}" for locale "${locale}"`,
      "invalid_payload",
    );
  }
  if (template.contentFormat !== "html") {
    throw new RendererError(
      `renderer-mail-html: template "${slug}" has contentFormat "${template.contentFormat}", only html is supported`,
      "other",
    );
  }
  if (!isMailTemplateMeta(template.meta)) {
    throw new RendererError(
      `renderer-mail-html: template "${slug}" has no valid mail meta (subject is required)`,
      "other",
    );
  }
  return { template, meta: template.meta };
}

type MailBody = {
  readonly contentHtml: string;
  readonly resourceFileRefs: ReadonlyMap<string, string>;
};

// Each data-resource image is referenced by cid; the bytes are read at send time, so
// the render result carries only file ref ids.
async function renderMailBody(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  template: TemplateResource,
  hbs: typeof Handlebars,
  context: Readonly<Record<string, unknown>>,
  style: {
    readonly appearance: MailLayoutAppearance | undefined;
    readonly stepsColor: string;
    readonly brandingLogoUrl: string | undefined;
  },
): Promise<{
  readonly contentHtml: string;
  readonly resourceFileRefs: ReadonlyMap<string, string>;
}> {
  const { appearance, stepsColor, brandingLogoUrl } = style;
  return resolving(`rendering the body of "${template.slug}" failed`, async () => {
    const resourceFileRefs = await resolveResourceFileRefs(
      tplApi,
      ctx,
      template,
      collectDocumentResourceKeys(template.content),
    );
    const variables = resolveTemplateVariables(
      ctx.registry,
      template.slug,
      template.variableSchema,
    );
    const handlebarsSource = compileDocumentBodyToHandlebars(template.content, variables, {
      resourceSrc: mailResourceSrc(resourceFileRefs, brandingLogoUrl),
      resourceImageMaxWidthPx: MAIL_IMAGE_MAX_WIDTH_PX,
      alignmentAsInlineStyle: true,
      buttonAsInlineStyle: true,
      tableAsInlineStyle: true,
      headingAsInlineStyle: true,
      stepsColor,
      ...(appearance?.buttonStyle !== undefined && { buttonInlineStyle: appearance.buttonStyle }),
      ...(appearance?.linkColor !== undefined && { linkColor: appearance.linkColor }),
    });
    const contentHtml = compileDocumentSource(
      hbs,
      handlebarsSource,
    )(withTextLineBreaks(hbs, context, variables));
    return { contentHtml, resourceFileRefs };
  });
}

// Meta lines only hold plain {{name}} references (checked on save); typed values
// need the same format helpers the body compiler adds, or money renders as "[object Object]".
function withFormatHelpers(source: string, variables: TemplateVariables): string {
  return source.replace(PLAIN_REFERENCE, (reference, name: string) => {
    const type = variables[name]?.type;
    const helper =
      type !== undefined && Object.hasOwn(META_FORMAT_HELPER_BY_TYPE, type)
        ? META_FORMAT_HELPER_BY_TYPE[type]
        : undefined;
    return helper === undefined ? reference : `{{${helper} ${name}}}`;
  });
}

function renderSubjectLine(
  hbs: typeof Handlebars,
  source: string,
  context: Readonly<Record<string, unknown>>,
  variables: TemplateVariables,
): string {
  return compileDocumentSource(hbs, withFormatHelpers(source, variables), { noEscape: true })(
    context,
  ).replace(LINE_BREAKS, "");
}

function renderFileNamePattern(
  hbs: typeof Handlebars,
  pattern: string,
  slug: string,
  context: Readonly<Record<string, unknown>>,
): string {
  // File names keep raw values: a formatted date or amount would put spaces into the name.
  return rendering(`rendering the attachment file name "${pattern}" of "${slug}" failed`, () =>
    renderSubjectLine(hbs, pattern, context, {}),
  );
}

function renderSubjectLines(
  hbs: typeof Handlebars,
  meta: MailTemplateMeta,
  slug: string,
  context: Readonly<Record<string, unknown>>,
  variables: TemplateVariables,
): { readonly subject: string; readonly previewText: string | undefined } {
  return rendering(`rendering subject or preview text of "${slug}" failed`, () => ({
    subject: renderSubjectLine(hbs, meta.subject, context, variables),
    previewText:
      meta.previewText === undefined
        ? undefined
        : renderSubjectLine(hbs, meta.previewText, context, variables),
  }));
}

// Chip and tone are author-chosen per mail; a chip without a known tone takes the accent tone.
function renderMailChrome(
  hbs: typeof Handlebars,
  meta: MailTemplateMeta,
  slug: string,
  context: Readonly<Record<string, unknown>>,
  variables: TemplateVariables,
  brandColor: string | undefined,
): {
  readonly tone: ToneColors | undefined;
  readonly headerChip: string;
  readonly footerNote: string;
} {
  const render = (source: string | undefined): string =>
    source === undefined ? "" : renderSubjectLine(hbs, source, context, variables).trim();
  return rendering(`rendering chip, tone or footer note of "${slug}" failed`, () => {
    const headerChip = render(meta.headerChip);
    const tone = readMailTone(render(meta.tone));
    return {
      tone:
        tone === undefined && headerChip === ""
          ? undefined
          : toneColors(tone ?? "accent", brandColor),
      headerChip,
      footerNote: render(meta.footerNote),
    };
  });
}

// Same fallback as for images (resolveResourceFileRefs): a tenant override of a system mail
// keeps the attachments the system mail carries.
async function resolveSystemAttachments(
  tplApi: TemplateResolverApi,
  template: TemplateResource,
): Promise<Pick<TemplateResource, "fileAttachments" | "pdfAttachmentLinks">> {
  if (template.scope !== "tenant") return {};
  try {
    const system = await tplApi.resolveTemplate({
      tenantId: SYSTEM_TENANT_ID,
      slug: template.slug,
      kind: template.kind,
      locale: template.locale,
    });
    return {
      fileAttachments: system.fileAttachments ?? [],
      pdfAttachmentLinks: system.pdfAttachmentLinks ?? [],
    };
  } catch (e) {
    if (e instanceof TemplateNotFoundError) return {};
    throw renderFailure(`resolving the system attachments of "${template.slug}" failed`, e);
  }
}

async function assembleMailAttachments(args: {
  readonly tplApi: TemplateResolverApi;
  readonly slug: string;
  readonly template: TemplateResource;
  readonly resourceFileRefs: ReadonlyMap<string, string>;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly locale: string;
  readonly renderFileName: (pattern: string) => string;
}): Promise<readonly MailAttachmentRef[]> {
  const { tplApi, slug, template, resourceFileRefs, variables, locale, renderFileName } = args;
  const inherited = await resolveSystemAttachments(tplApi, template);
  const inlineAttachments: readonly InlineAttachmentRef[] = [...resourceFileRefs].map(
    ([cid, fileRefId]) => ({ kind: "inline", cid, fileRefId }),
  );
  const renderedPdfs = buildRenderedPdfAttachments({
    slug,
    links: mergeInheritedAttachments(
      template.pdfAttachmentLinks ?? [],
      inherited.pdfAttachmentLinks ?? [],
      (link) => link.fileName,
    ),
    variables,
    locale,
    renderFileName,
  });
  return combineMailAttachments(
    slug,
    inlineAttachments,
    mergeInheritedAttachments(
      template.fileAttachments ?? [],
      inherited.fileAttachments ?? [],
      (file) => file.fileName,
    ),
    renderedPdfs,
  );
}

const MJML_FOOTER_SECTION =
  '<mj-section><mj-column><mj-text font-size="12px" color="#5A6170" align="center">{{{mailFooterHtml}}}</mj-text></mj-column></mj-section>';

// The platform footer (imprint, privacy, unsubscribe) must not depend on the layout author
// remembering the placeholder.
function withPlatformFooter(mjmlSource: string): string {
  if (mjmlSource.includes("mailFooterHtml")) return mjmlSource;
  const bodyEnd = mjmlSource.lastIndexOf("</mj-body>");
  return bodyEnd === -1
    ? mjmlSource
    : `${mjmlSource.slice(0, bodyEnd)}{{#if mailFooterHtml}}${MJML_FOOTER_SECTION}{{/if}}${mjmlSource.slice(bodyEnd)}`;
}

function compileLayoutMjml(
  layout: ResolvedLayout,
  hbs: typeof Handlebars,
  input: Omit<StructuredLayoutInput, "layoutHtml" | "compile">,
): string {
  // "other": the caller's payload is fine, the layout template is broken.
  return rendering("Handlebars compile failed for layout", () =>
    layout.format === "html"
      ? renderStructuredLayoutMjml({
          ...input,
          layoutHtml: layout.content,
          compile: (source) => compileDocumentSource(hbs, source),
        })
      : compileDocumentSource(
          hbs,
          withPlatformFooter(layout.content),
        )({
          ...input.context,
          content: input.contentHtml,
          mailFooterHtml: input.footerHtml,
        }),
  );
}

async function compileMjmlToHtml(mjmlSource: string): Promise<string> {
  // mjml@5 is async
  const mjmlResult = await mjml2html(mjmlSource, { validationLevel: "soft" });
  const errors = mjmlResult.errors ?? [];
  if (errors.length > 0) {
    const firstErrors = errors
      .slice(0, 3)
      .map((e) => `line ${e.line}: ${e.message}`)
      .join("; ");
    throw new RendererError(
      `renderer-mail-html: MJML compile produced ${errors.length} error(s) — ${firstErrors}`,
      "other",
    );
  }
  return mjmlResult.html;
}

function htmlToPlainText(html: string): string {
  return htmlToText(html, {
    wordwrap: 80,
    selectors: [
      { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
      { selector: "img", format: "skip" },
    ],
  });
}

function buildMailRenderResponse(args: {
  readonly subject: string;
  readonly previewText: string | undefined;
  readonly html: string;
  readonly text: string;
  readonly meta: MailTemplateMeta;
  readonly attachments: readonly MailAttachmentRef[];
  readonly template: TemplateResource;
  readonly layout: ResolvedLayout;
  readonly isDraft: boolean;
}): RenderResponse {
  const { subject, previewText, html, text, meta, attachments, template, layout, isDraft } = args;
  return {
    kind: "mail",
    subject,
    html,
    text,
    ...(previewText === undefined ? {} : { previewText }),
    ...(meta.senderName !== undefined && { fromName: meta.senderName }),
    ...(meta.replyTo !== undefined && { replyTo: meta.replyTo }),
    ...(attachments.length > 0 && { attachments }),
    ...(!isDraft && {
      template: {
        templateId: template.id,
        templateVersion: template.version,
        scope: template.scope,
      },
    }),
    ...(layout.ref === null ? {} : { layout: layout.ref }),
  };
}

async function resolveMailFooter(
  options: MailHtmlRenderOptions,
  ctx: RendererContext,
  locale: string,
): Promise<MailFooter | null> {
  const { footer } = options;
  if (footer === undefined) return null;
  return resolving("the mail footer resolver failed", () => footer({ locale, ctx }));
}

// The platform brand stands in only for the system tenant's own mails; another tenant never inherits it.
async function readMailBrand(
  ctx: RendererContext,
  options: MailHtmlRenderOptions,
): Promise<{ readonly tenantName: string; readonly brandColor: string | undefined }> {
  const platformBrand = isSystemTenant(ctx.tenantId) ? options.platformBrand : undefined;
  const [name, color] = await Promise.all([
    platformBrand === undefined ? readTenantName(ctx) : readBrandingTitle(ctx),
    readBrandingAccentColor(ctx),
  ]);
  return {
    tenantName: name ?? platformBrand?.title ?? "",
    brandColor: color ?? platformBrand?.accentColor,
  };
}

async function resolveBrandSuffix(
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

async function resolveMailSiteUrl(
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

// Only header, signature and footer reach the mail; a link elsewhere in the layout is never shown.
function layoutRegionsSource(layoutHtml: string): string {
  const { header, signature, footer } = readLayoutRegions(layoutHtml);
  return [header, signature, footer].join("");
}

// A structured layout shows the site and unsubscribe links inside the card and only the
// platform line below it; an mjml layout gets everything in one line.
function renderFooterParts(args: {
  readonly layout: ResolvedLayout;
  readonly footer: MailFooter | null;
  readonly unsubscribeUrl: string;
  readonly siteUrl: string | undefined;
  readonly locale: string;
  readonly note: MailFooterNote | undefined;
}): { readonly footerHtml: string; readonly bandLinksHtml: string } {
  const { layout, footer, unsubscribeUrl, locale, note } = args;
  const structured = layout.format === "html";
  const linkedRegions = structured ? layoutRegionsSource(layout.content) : "";
  const layoutLinksUnsubscribe = layoutLinksToPlaceholder(linkedRegions, "unsubscribeUrl");
  const footerHtml = buildMailFooterHtml({
    footer,
    unsubscribeUrl: structured ? "" : unsubscribeUrl,
    locale,
    layoutLinksImprint: layoutLinksToPlaceholder(linkedRegions, "imprint"),
    layoutLinksUnsubscribe,
    note: structured ? undefined : note,
  });
  return {
    footerHtml,
    bandLinksHtml: structured
      ? buildMailBandLinksHtml({
          siteUrl: args.siteUrl,
          unsubscribeUrl,
          locale,
          layoutLinksUnsubscribe,
          note,
        })
      : "",
  };
}

export async function readMailChrome(
  req: MailChromeRequest,
  ctx: RendererContext,
  options: MailHtmlRenderOptions = {},
): Promise<MailPageChrome> {
  const { locale } = req;
  const [brand, footer, siteUrl, brandSuffix, logoUrl] = await Promise.all([
    readMailBrand(ctx, options),
    resolveMailFooter(options, ctx, locale),
    resolveMailSiteUrl(options, ctx, locale),
    resolveBrandSuffix(options, ctx, locale),
    readChromeLogoSrc(ctx),
  ]);
  const { tenantName, brandColor: accentColor } = brand;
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

const mailFooterNoteSchema = z.object({
  reason: z.string().min(1),
  topicLink: z.string().min(1).optional(),
  settings: z.object({ label: z.string().min(1), url: z.string().min(1) }).optional(),
  openInApp: z.object({ label: z.string().min(1), url: z.string().min(1) }).optional(),
});

function mailFooterNoteOf(
  variables: Readonly<Record<string, unknown>>,
): MailFooterNote | undefined {
  const parsed = mailFooterNoteSchema.safeParse(variables[MAIL_FOOTER_NOTE_VARIABLE]);
  return parsed.success ? parsed.data : undefined;
}

export async function mailHtmlRender(
  req: RenderRequest,
  ctx: RendererContext,
  options: MailHtmlRenderOptions = {},
): Promise<RenderResponse> {
  if (req.kind !== "mail") {
    // Foundation selects plugins only for matching kinds; defensive guard.
    throw new RendererError(
      `renderer-mail-html supports only kind="mail", got "${req.kind}"`,
      "invalid_payload",
    );
  }
  const { slug, locale, variables, unsubscribeUrl, draft } = req.payload;

  const tplApi = createTemplateResolverApi(ctx.db, ctx.registry);
  const { template, meta } = await resolveMailTemplate(tplApi, ctx, slug, locale, draft);
  const [format, brand, footer, siteUrl, brandSuffix, brandingLogoUrl] = await Promise.all([
    readDocumentFormat(ctx, locale),
    readMailBrand(ctx, options),
    resolveMailFooter(options, ctx, locale),
    resolveMailSiteUrl(options, ctx, locale),
    resolveBrandSuffix(options, ctx, locale),
    readBrandingLogoUrl(ctx),
  ]);
  const { tenantName } = brand;
  const layout = (await resolveMailLayout(tplApi, ctx, meta, locale)) ?? (await inCodeLayout(ctx));
  const hbs = createDocumentHandlebars(format);
  const systemPlaceholders = {
    tenantName,
    signature: "",
    imprint: safeFooterUrl(footer?.imprint),
    unsubscribeUrl: unsubscribeUrl ?? "",
  };
  // A mail whose sender names no app speaks as the tenant (or the platform brand).
  const context = {
    ...(tenantName !== "" && { appName: tenantName }),
    ...variables,
    ...systemPlaceholders,
  };
  const variableDefs = resolveTemplateVariables(
    ctx.registry,
    template.slug,
    template.variableSchema,
  );

  // Only a structured (html) layout carries appearance; an mjml layout keeps its own look.
  const { brandColor } = brand;
  const structured = layout.format === "html";
  const accentColor =
    structured && mailLayoutAppearance(layout.appearanceMeta).accentLine ? brandColor : undefined;
  const appearance = structured
    ? mailLayoutAppearance(layout.appearanceMeta, accentColor)
    : undefined;
  const chrome = renderMailChrome(hbs, meta, slug, context, variableDefs, brandColor);
  const body = await renderMailBody(tplApi, ctx, template, hbs, context, {
    appearance,
    stepsColor: chrome.tone?.bar ?? brandColor ?? DEFAULT_ACCENT_COLOR,
    brandingLogoUrl,
  });
  const layoutFileRefs = await resolveLayoutFileRefs(tplApi, ctx, layout);
  const resourceFileRefs = mergeResourceFileRefs(body.resourceFileRefs, layoutFileRefs);
  const attachments = await assembleMailAttachments({
    tplApi,
    slug,
    template,
    resourceFileRefs,
    variables,
    locale,
    renderFileName: (pattern) => renderFileNamePattern(hbs, pattern, slug, context),
  });
  const { subject, previewText } = renderSubjectLines(hbs, meta, slug, context, variableDefs);

  const mjmlSource = compileLayoutMjml(layout, hbs, {
    contentHtml: body.contentHtml,
    context: {
      ...systemPlaceholders,
      mailSentBy:
        tenantName === ""
          ? ""
          : mailChromeText(locale, "mail.footer.sentBy", { sender: tenantName }),
      lang: locale,
      subject,
      previewText: previewText ?? "",
    },
    resourceSrc: mailResourceSrc(resourceFileRefs, brandingLogoUrl),
    ...(appearance !== undefined && { appearance }),
    ...(accentColor !== undefined && { accentColor }),
    ...(chrome.tone !== undefined && { tone: chrome.tone }),
    ...(layout.brandHeader !== undefined && {
      brandHeaderHtml: brandHeaderHtml({
        tenantName,
        suffix: brandSuffix,
        logoSrc: layout.brandHeader.hasLogo ? `cid:${LOGO_RESOURCE_KEY}` : brandingLogoUrl,
        accentColor: brandColor ?? DEFAULT_ACCENT_COLOR,
      }),
    }),
    headerChip: chrome.headerChip,
    footerNote: chrome.footerNote,
    ...renderFooterParts({
      layout,
      footer,
      unsubscribeUrl: systemPlaceholders.unsubscribeUrl,
      siteUrl,
      locale,
      note: mailFooterNoteOf(variables),
    }),
  });
  const html = await compileMjmlToHtml(mjmlSource);

  return buildMailRenderResponse({
    subject,
    previewText,
    html,
    text: htmlToPlainText(html),
    meta,
    attachments,
    template,
    layout,
    isDraft: draft !== undefined,
  });
}
