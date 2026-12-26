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
  MAIL_FOOTER_NOTE_VARIABLE,
  type MailAttachmentRef,
  type MailFooterNote,
  type RendererContext,
  RendererError,
  type RenderRequest,
  type RenderResponse,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  collectDocumentResourceKeys,
  compileDocumentBodyToHandlebars,
  createTemplateResolverApi,
  type MailLayoutAppearance,
  type MailTemplateMeta,
  mailLayoutAppearance,
  readLayoutRegions,
  resolveTemplateVariables,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { TemplateVariables } from "@cosmicdrift/kumiko-framework/engine";
import { convert as htmlToText } from "html-to-text";
import mjml2html from "mjml";
import * as z from "zod";
import {
  compileDocumentSource,
  createDocumentHandlebars,
  LOGO_RESOURCE_KEY,
  mergeResourceFileRefs,
  readDocumentFormat,
  resolveResourceFileRefs,
  withTextLineBreaks,
} from "./document-kit.ts";
import { assembleMailAttachments } from "./mail-attachments.ts";
import {
  type MailHtmlRenderOptions,
  readMailBrand,
  resolveBrandSuffix,
  resolveMailFooter,
  resolveMailSiteUrl,
} from "./mail-brand.ts";
import { brandHeaderHtml, DEFAULT_ACCENT_COLOR } from "./mail-chrome.ts";
import {
  buildMailBandLinksHtml,
  buildMailFooterHtml,
  layoutLinksToPlaceholder,
  type MailFooter,
  safeFooterUrl,
} from "./mail-footer.ts";
import {
  inCodeLayout,
  type ResolvedLayout,
  resolveLayoutFileRefs,
  resolveMailLayout,
} from "./mail-layout.ts";
import { lineRenderer, renderMailChrome, renderSubjectLines } from "./mail-lines.ts";
import { rendering, resolving } from "./mail-render-failure.ts";
import { mailChromeText } from "./mail-strings.ts";
import { resolveMailTemplate } from "./mail-template-source.ts";
import {
  MAIL_IMAGE_MAX_WIDTH_PX,
  renderStructuredLayoutMjml,
  type StructuredLayoutInput,
} from "./structured-layout.ts";

function mailResourceSrc(
  resourceFileRefs: ReadonlyMap<string, string>,
  brandingLogoUrl: string | undefined,
): (key: string) => string | undefined {
  return (key) => {
    if (resourceFileRefs.has(key)) return `cid:${key}`;
    return key === LOGO_RESOURCE_KEY ? brandingLogoUrl : undefined;
  };
}

type MailBody = {
  readonly contentHtml: string;
  readonly resourceFileRefs: ReadonlyMap<string, string>;
};

// Each data-resource image is referenced by cid; the bytes are read at send time, so
// the render result carries only file ref ids.
async function renderMailBody(args: {
  readonly tplApi: TemplateResolverApi;
  readonly ctx: RendererContext;
  readonly template: TemplateResource;
  readonly hbs: typeof Handlebars;
  readonly context: Readonly<Record<string, unknown>>;
  readonly variables: TemplateVariables;
  readonly appearance: MailLayoutAppearance | undefined;
  readonly stepsColor: string;
  readonly brandingLogoUrl: string | undefined;
}): Promise<MailBody> {
  const { tplApi, ctx, template, hbs, context, variables } = args;
  const { appearance, stepsColor, brandingLogoUrl } = args;
  return resolving(`rendering the body of "${template.slug}" failed`, async () => {
    const resourceFileRefs = await resolveResourceFileRefs(
      tplApi,
      ctx,
      template,
      collectDocumentResourceKeys(template.content),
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

// Only a structured (html) layout carries appearance; an mjml layout keeps its own look.
function layoutStyle(
  layout: ResolvedLayout,
  brandColor: string | undefined,
): {
  readonly appearance: MailLayoutAppearance | undefined;
  readonly accentColor: string | undefined;
} {
  if (layout.format !== "html") return { appearance: undefined, accentColor: undefined };
  const accentColor = mailLayoutAppearance(layout.appearanceMeta).accentLine
    ? brandColor
    : undefined;
  return { appearance: mailLayoutAppearance(layout.appearanceMeta, accentColor), accentColor };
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
  const [format, brand, footer, siteUrl, brandSuffix] = await Promise.all([
    readDocumentFormat(ctx, locale),
    readMailBrand(ctx, options),
    resolveMailFooter(options, ctx, locale),
    resolveMailSiteUrl(options, ctx, locale),
    resolveBrandSuffix(options, ctx, locale),
  ]);
  const { brandColor, logoUrl: brandingLogoUrl } = brand;
  // A system tenant without a brand has no name; the app name the sender passes stands in.
  const appName = typeof variables["appName"] === "string" ? variables["appName"] : "";
  const tenantName = brand.tenantName === "" ? appName : brand.tenantName;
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

  const { appearance, accentColor } = layoutStyle(layout, brandColor);
  const renderLine = lineRenderer(hbs, context, variableDefs);
  const chrome = renderMailChrome(renderLine, meta, slug, brandColor);
  const body = await renderMailBody({
    tplApi,
    ctx,
    template,
    hbs,
    context,
    variables: variableDefs,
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
    // File names keep raw values: a formatted date or amount would put spaces into the name.
    renderFileName: (pattern) =>
      rendering(`rendering the attachment file name "${pattern}" of "${slug}" failed`, () =>
        lineRenderer(hbs, context, {})(pattern),
      ),
  });
  const { subject, previewText } = renderSubjectLines(renderLine, meta, slug);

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
