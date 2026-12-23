// Which template and layout a document-pdf render uses, stored or drafted.

import {
  type DocumentPdfDraft,
  type RenderedTemplateRef,
  type RendererContext,
  RendererError,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  effectivePdfLayout,
  type LayoutRegions,
  type PdfLayoutMeta,
  type PdfTemplateMeta,
  readLayoutRegions,
  readPdfLayoutMeta,
  readPdfTemplateMeta,
  resolveTrustedLayout,
  revalidateStoredTemplateBody,
  sanitizeDocumentHtml,
  TemplateNotFoundError,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";

export type DocumentInput = {
  readonly slug: string;
  readonly locale: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly draft?: DocumentPdfDraft;
  readonly working?: boolean;
  readonly postal?: boolean;
  /** Whose row the draft edits: a SystemAdmin edits the system row, everyone else the tenant's own. */
  readonly draftScope?: "system" | "tenant";
};

export type ResolvedPdfLayout = {
  readonly regions: LayoutRegions;
  readonly template: TemplateResource | null;
  readonly ref: RenderedTemplateRef | null;
};

export type DocumentSources = {
  readonly template: TemplateResource;
  readonly meta: PdfTemplateMeta | null;
  readonly layoutSlug: string;
  readonly layout: ResolvedPdfLayout;
  readonly layoutMeta: PdfLayoutMeta;
};

const EMPTY_REGIONS: LayoutRegions = { header: "", signature: "", footer: "" };

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function resolvePdfTemplate(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  slug: string,
  locale: string,
): Promise<TemplateResource> {
  const resolveFor = (tenantId: RendererContext["tenantId"]) =>
    tplApi.resolveTemplate({ tenantId, slug, kind: "document-pdf", locale });
  let template: TemplateResource;
  try {
    template =
      revalidateStoredTemplateBody(await resolveFor(ctx.tenantId)) ??
      (await resolveFor(SYSTEM_TENANT_ID));
  } catch (e) {
    if (e instanceof TemplateNotFoundError) {
      throw new RendererError(
        `renderer-puppeteer-client: no document-pdf template "${slug}" for locale "${locale}"`,
        "invalid_payload",
      );
    }
    throw new RendererError(
      `renderer-puppeteer-client: template resolution failed — ${messageOf(e)}`,
      "other",
    );
  }
  if (template.contentFormat !== "html") {
    throw new RendererError(
      `renderer-puppeteer-client: template "${slug}" has contentFormat "${template.contentFormat}", only html is supported`,
      "invalid_payload",
    );
  }
  return template;
}

async function findStoredPdfTemplate(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  slug: string,
  locale: string,
): Promise<TemplateResource | null> {
  try {
    return await resolvePdfTemplate(tplApi, ctx, slug, locale);
  } catch (e) {
    if (e instanceof RendererError && e.code === "invalid_payload") return null;
    throw e;
  }
}

// The draft comes from a caller outside the write pipeline, so it passes the document
// sanitizer and the meta check again instead of being trusted as already gated.
// Images come from the caller's own row of this slug and locale whatever its status: a
// tenant that only saved a draft has no active row, yet its draft already links the logo.
async function resolveDraftedTemplate(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  input: DocumentInput,
  draft: DocumentPdfDraft,
): Promise<TemplateResource> {
  const { slug, locale } = input;
  const stored = await findStoredPdfTemplate(tplApi, ctx, slug, locale);
  const own = await tplApi.findExact({
    tenantId: ctx.tenantId,
    slug,
    kind: "document-pdf",
    locale,
    ...(input.draftScope === "system" && { scope: input.draftScope }),
  });
  const sanitized = sanitizeDocumentHtml(draft.content);
  if (!sanitized.ok) {
    throw new RendererError(
      `renderer-puppeteer-client: draft of "${slug}" violates the document rules (${sanitized.violations.map((v) => v.code).join(", ")})`,
      "invalid_payload",
    );
  }
  const base: TemplateResource = stored ??
    own ?? {
      id: "",
      version: 0,
      tenantId: "",
      slug,
      kind: "document-pdf",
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
    linkedResources: { ...(own ?? stored ?? base).linkedResources },
    scope: (own ?? base).scope,
    content: sanitized.html,
    contentFormat: "html",
    meta: draft.meta,
    variableSchema: { ...(draft.variableSchema ?? base.variableSchema) },
  };
}

async function resolvePdfLayout(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  query: { readonly slug: string; readonly locale: string; readonly working: boolean },
  alreadyResolved: TemplateResource | null,
): Promise<ResolvedPdfLayout> {
  try {
    const layout = await resolveTrustedLayout(
      tplApi,
      { tenantId: ctx.tenantId, kind: "pdf-layout", ...query },
      alreadyResolved ?? undefined,
    );
    return {
      regions: readLayoutRegions(layout.content),
      template: layout,
      ref: { templateId: layout.id, templateVersion: layout.version, scope: layout.scope },
    };
  } catch (e) {
    // Only "no layout seeded" falls back to the layout-less default; other failures
    // must not silently strip the letterhead from every document.
    if (!(e instanceof TemplateNotFoundError)) {
      throw new RendererError(
        `renderer-puppeteer-client: layout resolution failed — ${messageOf(e)}`,
        "other",
      );
    }
    return { regions: EMPTY_REGIONS, template: null, ref: null };
  }
}

export async function loadDocumentSources(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  input: DocumentInput,
): Promise<DocumentSources> {
  const { locale } = input;
  const template =
    input.draft === undefined
      ? await resolvePdfTemplate(tplApi, ctx, input.slug, locale)
      : await resolveDraftedTemplate(tplApi, ctx, input, input.draft);
  const meta = readPdfTemplateMeta(template.meta);
  const working = input.working ?? input.draft !== undefined;
  const { slug: layoutSlug, resolved } = await effectivePdfLayout(
    ctx,
    ctx.tenantId,
    meta?.layoutSlug,
    locale,
    working,
  );
  const layout = await resolvePdfLayout(
    tplApi,
    ctx,
    { slug: layoutSlug, locale, working },
    resolved,
  );
  const layoutMeta = readPdfLayoutMeta(layout.template?.meta ?? null);
  return {
    template,
    meta,
    layoutSlug,
    layout,
    layoutMeta: input.postal === true ? { ...layoutMeta, postal: true } : layoutMeta,
  };
}
