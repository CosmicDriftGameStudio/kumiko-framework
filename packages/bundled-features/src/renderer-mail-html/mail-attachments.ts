import {
  MAX_EMAIL_ATTACHMENTS,
  MAX_RENDERED_PDF_VARIABLES_BYTES,
  sanitizePdfAttachmentFileName,
  withoutDeliveryEnvelopeKeys,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  type FileAttachmentRef,
  type InlineAttachmentRef,
  type MailAttachmentRef,
  type RenderedPdfAttachmentRef,
  RendererError,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  TemplateNotFoundError,
  type TemplatePdfAttachmentLink,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { renderFailure } from "./mail-render-failure.ts";

export function buildRenderedPdfAttachments(args: {
  readonly slug: string;
  readonly links: readonly TemplatePdfAttachmentLink[];
  readonly variables: Readonly<Record<string, unknown>>;
  readonly locale: string;
  readonly renderFileName: (pattern: string) => string;
}): readonly RenderedPdfAttachmentRef[] {
  const { slug, links, locale, renderFileName } = args;
  if (links.length === 0) return [];
  const variables = withoutDeliveryEnvelopeKeys(args.variables);
  if (Buffer.byteLength(JSON.stringify(variables)) > MAX_RENDERED_PDF_VARIABLES_BYTES) {
    throw new RendererError(
      `renderer-mail-html: the variables of mail "${slug}" exceed ${MAX_RENDERED_PDF_VARIABLES_BYTES} bytes as JSON, too large to hand to the attached PDF`,
      "invalid_payload",
    );
  }
  return links.map((link) => ({
    kind: "rendered-pdf",
    templateSlug: link.templateSlug,
    variables,
    locale,
    fileName: sanitizePdfAttachmentFileName(renderFileName(link.fileName), link.templateSlug),
  }));
}

// Inline images come first so their order in the mail matches the body; the delivery layer
// rejects more than MAX_EMAIL_ATTACHMENTS, so the render fails here with the slug instead.
export function combineMailAttachments(
  slug: string,
  inline: readonly InlineAttachmentRef[],
  files: readonly FileAttachmentRef[],
  renderedPdfs: readonly RenderedPdfAttachmentRef[],
): readonly MailAttachmentRef[] {
  const attachments = [...inline, ...files, ...renderedPdfs];
  if (attachments.length > MAX_EMAIL_ATTACHMENTS) {
    throw new RendererError(
      `renderer-mail-html: mail "${slug}" would carry ${attachments.length} attachments (${inline.length} inline images, ${files.length} files, ${renderedPdfs.length} rendered PDFs), the limit is ${MAX_EMAIL_ATTACHMENTS}`,
      "other",
    );
  }
  return attachments;
}

// A tenant override carries its own links only; what the overridden system mail attaches
// must not silently vanish. Attachments are slot-less here, so an own attachment with the
// same file name replaces the inherited one.
export function mergeInheritedAttachments<T>(
  own: readonly T[],
  inherited: readonly T[],
  fileNameOf: (attachment: T) => string,
): readonly T[] {
  const ownNames = new Set(own.map((attachment) => fileNameOf(attachment).toLowerCase()));
  return [
    ...inherited.filter((attachment) => !ownNames.has(fileNameOf(attachment).toLowerCase())),
    ...own,
  ];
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

export async function assembleMailAttachments(args: {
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
