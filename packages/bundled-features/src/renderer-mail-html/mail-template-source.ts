// Where a mail's template comes from: the stored one (tenant, else system) or a caller's draft.

import {
  type MailDraft,
  type RendererContext,
  RendererError,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  fileAttachmentsOf,
  imageLinksOf,
  isMailTemplateMeta,
  isSystemOnlyTemplate,
  type MailTemplateMeta,
  parseTemplateMeta,
  pdfAttachmentLinksOf,
  revalidateStoredTemplateBody,
  sanitizeDocumentHtml,
  TemplateNotFoundError,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { renderFailure } from "./mail-render-failure.ts";

async function findStoredMailTemplate(
  tplApi: TemplateResolverApi,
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

export async function resolveMailTemplate(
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
