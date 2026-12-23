import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type HandlerContext,
  type SessionUser,
  templateVariablesToZod,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  type KumikoError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
  validationErrorFromZod,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { createEmailAttachmentReader, createTemplateMailRenderer } from "../delivery/index.ts";
import { fileContextForTenant } from "../file-foundation/index.ts";
import {
  collectRendererPlugins,
  type MailAttachmentRef,
  RendererError,
  type RendererPlugin,
  selectRendererPlugin,
} from "../renderer-foundation/index.ts";
import {
  createTemplateResolverApi,
  isRowDeliveredTo,
  TemplateNotFoundError,
  type TemplateResource,
} from "./api.ts";
import { collectDocumentResourceKeys } from "./compile-document-body.ts";
import { parseStoredJson } from "./handlers/template-gates.ts";
import { effectivePdfLayout } from "./handlers/tenant-settings.ts";
import { validateTemplateDraft } from "./handlers/validate.query.ts";
import {
  type LayoutRegions,
  readLayoutRegions,
  type TemplateWriteScope,
} from "./layout-regions.ts";
import { type LinkedResourceEntry, parseLinkedResourceEntries } from "./linked-resources.ts";
import {
  describeAttachments,
  estimateMailBytes,
  type PreviewAttachment,
} from "./mail-preview-attachments.ts";
import { buildDisplayHtml } from "./preview-display-html.ts";
import { resolveTrustedLayout } from "./stored-template-body.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";
import { deliveryPolicyOf } from "./template-delivery-policy.ts";
import {
  isMailTemplateMeta,
  type MailTemplateMeta,
  type PdfTemplateMeta,
  parseTemplateMeta,
  readPdfTemplateMeta,
} from "./template-meta.ts";
import { labelTextFor, sampleValuesFor } from "./template-sample-values.ts";
import {
  DEFAULT_MAIL_LAYOUT_SLUG,
  MAIL_PREVIEW_MAX_BYTES,
  type TemplateScope,
} from "./web/constants.ts";
import { TemplateResolverErrors } from "./web/qualified-names.ts";

export type PreviewCheckCode =
  "resources_resolved" | "text_present" | "size_under_cap" | "required_placeholders";

export type PreviewCheck = {
  readonly code: PreviewCheckCode;
  readonly ok: boolean;
  readonly i18nKey: string;
  readonly params?: Readonly<Record<string, unknown>>;
};

export type PreviewLayout = {
  readonly slug: string;
  readonly scope: TemplateScope;
  readonly html: string;
  readonly regions: LayoutRegions;
};

export type TemplatePreviewInput = {
  readonly slug: string;
  readonly kind: "mail" | "document-pdf";
  readonly locale: string;
  readonly content?: string | undefined;
  readonly meta?: unknown;
  readonly variableSchema: Readonly<Record<string, unknown>>;
  /** Replaces the declared example values for the named variables. */
  readonly variables?: Readonly<Record<string, unknown>> | undefined;
};

type ValidationResponse = Awaited<ReturnType<typeof validateTemplateDraft>>["response"];

export type TemplatePreview = {
  readonly kind: TemplatePreviewInput["kind"];
  readonly subject: string | null;
  readonly previewText: string | null;
  readonly html: string;
  /** Mail only: `html` with resolved inline images as data URIs, for showing in a browser. */
  readonly displayHtml?: string;
  readonly text: string | null;
  readonly attachments: readonly PreviewAttachment[];
  readonly layout: PreviewLayout | null;
  /** Mail only: which layout version the html was rendered through. */
  readonly mailLayout?: {
    readonly slug: string;
    readonly scope: TemplateScope;
    readonly version: number;
  } | null;
  /** The values the preview was actually rendered with: examples plus any overrides. */
  readonly sampleValues: Readonly<Record<string, unknown>>;
  readonly checks: readonly PreviewCheck[];
  readonly validation: ValidationResponse;
};

export type TemplatePreviewOutcome =
  | {
      readonly ok: true;
      readonly preview: TemplatePreview;
      /** What the send path needs to attach; kept out of the response shown to the editor. */
      readonly mailAttachments: readonly MailAttachmentRef[];
      readonly sender: { readonly fromName?: string; readonly replyTo?: string };
    }
  | { readonly ok: false; readonly error: KumikoError };

const failed = (error: KumikoError): TemplatePreviewOutcome => ({ ok: false, error });

async function loadStoredDraft(
  ctx: HandlerContext,
  user: SessionUser,
  input: TemplatePreviewInput,
): Promise<TemplateResource | null> {
  try {
    return await createTemplateResolverApi(ctx.db, ctx.registry).resolveTemplate({
      tenantId: user.tenantId,
      slug: input.slug,
      kind: input.kind,
      locale: input.locale,
    });
  } catch (e) {
    if (e instanceof TemplateNotFoundError) return null;
    throw e;
  }
}

// The row an editor is working on, whatever its status: the stored template only resolves when
// active, so a draft would otherwise lose the images and attachments uploaded to it.
async function loadEditedRowResources(
  ctx: HandlerContext,
  user: SessionUser,
  input: TemplatePreviewInput,
): Promise<Record<string, LinkedResourceEntry> | undefined> {
  const rows = await selectMany<TemplateResourceRow>(
    ctx.db,
    templateResourcesTable,
    { tenantId: user.tenantId, slug: input.slug, kind: "mail", locale: input.locale },
    { limit: 1 },
  );
  const row = rows[0];
  if (row === undefined) return undefined;
  if (!(await isRowDeliveredTo(ctx.db, deliveryPolicyOf(ctx.registry), user, row)))
    return undefined;
  return parseLinkedResourceEntries(row.linkedResources);
}

async function resolvePreviewPdfLayout(
  ctx: HandlerContext,
  user: SessionUser,
  ownSlug: string | undefined,
  locale: string,
  working: boolean,
): Promise<PreviewLayout | null> {
  const { slug, resolved } = await effectivePdfLayout(ctx, user.tenantId, ownSlug, locale, working);
  const api = createTemplateResolverApi(ctx.db, ctx.registry);
  try {
    const layout = await resolveTrustedLayout(
      api,
      { tenantId: user.tenantId, slug, kind: "pdf-layout", locale, working },
      resolved ?? undefined,
    );
    return {
      slug,
      scope: layout.scope,
      html: layout.content,
      regions: readLayoutRegions(layout.content),
    };
  } catch (e) {
    if (e instanceof TemplateNotFoundError) return null;
    throw e;
  }
}

function missingItemsCheck(
  code: PreviewCheckCode,
  i18nKey: string,
  missing: readonly string[],
): PreviewCheck {
  return { code, ok: missing.length === 0, i18nKey, params: { missing } };
}

const missingResourceCheck = (missing: readonly string[]): PreviewCheck =>
  missingItemsCheck("resources_resolved", "templateResolver.checks.resourcesResolved", missing);

const requiredPlaceholdersCheck = (missing: readonly string[]): PreviewCheck =>
  missingItemsCheck(
    "required_placeholders",
    "templateResolver.checks.requiredPlaceholders",
    missing,
  );

function toRenderFailure(e: unknown): TemplatePreviewOutcome {
  if (!(e instanceof RendererError)) throw e;
  return failed(
    new UnprocessableError(TemplateResolverErrors.previewRenderFailed, {
      i18nKey: "templateResolver.errors.preview.renderFailed",
      details: { code: e.code },
    }),
  );
}

type PreviewArgs = {
  readonly input: TemplatePreviewInput;
  readonly content: string;
  readonly meta: ReturnType<typeof parseTemplateMeta>;
  readonly variableSchema: Readonly<Record<string, unknown>>;
  readonly sampleValues: Readonly<Record<string, unknown>>;
  readonly validation: ValidationResponse;
};

// Only a plugin that prints documents can show the filled-in page; without one the editor
// still gets the body and the raw layout, just without placeholder values.
function documentPreviewPlugin(ctx: HandlerContext): RendererPlugin | null {
  try {
    const plugin = selectRendererPlugin(collectRendererPlugins(ctx.registry), "document-pdf");
    return plugin.previewDocument === undefined ? null : plugin;
  } catch (e) {
    if (e instanceof RendererError && e.code === "no_plugin_for_kind") return null;
    throw e;
  }
}

type PrintedDocument = Awaited<ReturnType<NonNullable<RendererPlugin["previewDocument"]>>>;

function toPreviewLayout(layout: PrintedDocument["layout"]): PreviewLayout | null {
  if (layout === null) return null;
  const { slug, scope, headerHtml, signatureHtml, footerHtml } = layout;
  return {
    slug,
    scope,
    html: `${headerHtml}${signatureHtml}${footerHtml}`,
    regions: { header: headerHtml, signature: signatureHtml, footer: footerHtml },
  };
}

async function renderDocumentPreview(
  ctx: HandlerContext,
  user: SessionUser,
  args: PreviewArgs,
): Promise<TemplatePreviewOutcome> {
  const { input, content, meta, validation, sampleValues } = args;
  const pdfMeta = meta.ok ? readPdfTemplateMeta(meta.meta) : null;
  const requiredCheck = requiredPlaceholdersCheck(validation.missingRequired);
  const plugin = documentPreviewPlugin(ctx);
  const working = input.content !== undefined;

  // A printed document carries no mail fields; only the page itself differs per branch.
  const outcome = (
    html: string,
    layout: PreviewLayout | null,
    missingResources: readonly string[],
  ): TemplatePreviewOutcome => ({
    ok: true,
    mailAttachments: [],
    sender: {},
    preview: {
      kind: "document-pdf",
      subject: null,
      previewText: null,
      html,
      text: null,
      attachments: [],
      layout,
      sampleValues,
      checks: [missingResourceCheck(missingResources), requiredCheck],
      validation,
    },
  });

  if (plugin?.previewDocument === undefined) {
    return outcome(
      content,
      await resolvePreviewPdfLayout(ctx, user, pdfMeta?.layoutSlug, input.locale, working),
      validation.warnings.map((w) => w.detail),
    );
  }

  let document: PrintedDocument;
  try {
    document = await plugin.previewDocument(
      {
        slug: input.slug,
        locale: input.locale,
        variables: sampleValues,
        draft: { content, meta: pdfMeta, variableSchema: args.variableSchema },
        working,
      },
      {
        db: ctx.db,
        registry: ctx.registry,
        tenantId: user.tenantId,
        ...(ctx.config !== undefined && { config: ctx.config }),
        filesForTenant: (fileTenantId) =>
          fileContextForTenant(ctx, ctx.user.tenantId, fileTenantId),
      },
    );
  } catch (e) {
    return toRenderFailure(e);
  }
  return outcome(document.bodyHtml, toPreviewLayout(document.layout), document.missingResourceKeys);
}

export type DocumentDraftOutcome =
  | {
      readonly ok: true;
      readonly content: string;
      readonly meta: PdfTemplateMeta | null;
      readonly variableSchema: Readonly<Record<string, unknown>>;
      readonly sampleValues: Readonly<Record<string, unknown>>;
    }
  | { readonly ok: false; readonly error: KumikoError };

// The caller derives `scope` once from the role (SystemAdmin edits the system row), so the write
// gates and the print see the same row: a failing draft is rejected with the same problems as a save.
export async function evaluateDocumentDraft(
  ctx: HandlerContext,
  user: SessionUser,
  scope: TemplateWriteScope,
  draft: {
    readonly slug: string;
    readonly locale: string;
    readonly content: string;
    readonly meta?: unknown;
    readonly variableSchema: Readonly<Record<string, unknown>>;
  },
): Promise<DocumentDraftOutcome> {
  const { response, evaluation } = await validateTemplateDraft(ctx, user, {
    slug: draft.slug,
    kind: "document-pdf",
    contentFormat: "html",
    content: draft.content,
    meta: draft.meta,
    variableSchema: draft.variableSchema,
    locale: draft.locale,
    scope,
  });
  if (!evaluation.ok) {
    return { ok: false, error: new ValidationError({ fields: [...evaluation.issues] }) };
  }
  const meta = parseTemplateMeta("document-pdf", parseStoredJson(evaluation.metaJson));
  return {
    ok: true,
    content: evaluation.content ?? "",
    meta: meta.ok ? readPdfTemplateMeta(meta.meta) : null,
    variableSchema: draft.variableSchema,
    sampleValues: sampleValuesFor(response.variables, labelTextFor(ctx, draft.locale)),
  };
}

type DraftSource = {
  readonly content: string;
  readonly meta: unknown;
  readonly variableSchema: Readonly<Record<string, unknown>>;
};

// The posted draft when it carries content, else the stored template; null when none is stored.
async function resolveDraftSource(
  ctx: HandlerContext,
  user: SessionUser,
  input: TemplatePreviewInput,
): Promise<DraftSource | null> {
  if (input.content !== undefined) {
    return { content: input.content, meta: input.meta, variableSchema: input.variableSchema };
  }
  return loadStoredDraft(ctx, user, input);
}

function mailPreviewChecks(mail: {
  readonly content: string;
  readonly rendered: { readonly html: string; readonly text: string };
  readonly attachments: readonly PreviewAttachment[];
  readonly missingAttachments: readonly string[];
  readonly missingPlaceholders: readonly string[];
}): PreviewCheck[] {
  const { rendered, attachments } = mail;
  const resolvedCids = new Set(
    attachments.flatMap((attachment) => (attachment.kind === "inline" ? [attachment.cid] : [])),
  );
  const unresolved = collectDocumentResourceKeys(mail.content).filter(
    (key) => !resolvedCids.has(key),
  );
  const totalBytes = estimateMailBytes({ html: rendered.html, text: rendered.text, attachments });
  return [
    missingResourceCheck([...unresolved, ...mail.missingAttachments]),
    {
      code: "text_present",
      ok: rendered.text.trim() !== "",
      i18nKey: "templateResolver.checks.textPresent",
    },
    {
      code: "size_under_cap",
      ok: totalBytes <= MAIL_PREVIEW_MAX_BYTES,
      i18nKey: "templateResolver.checks.sizeUnderCap",
      params: { totalBytes, maxBytes: MAIL_PREVIEW_MAX_BYTES },
    },
    requiredPlaceholdersCheck(mail.missingPlaceholders),
  ];
}

async function renderMailPreview(
  ctx: HandlerContext,
  user: SessionUser,
  args: PreviewArgs,
): Promise<TemplatePreviewOutcome> {
  const { input, content, meta, validation, sampleValues, variableSchema } = args;
  if (!meta.ok || !isMailTemplateMeta(meta.meta)) {
    return failed(
      new UnprocessableError(TemplateResolverErrors.previewRenderFailed, {
        i18nKey: "templateResolver.errors.preview.renderFailed",
        details: { code: "invalid_meta" },
      }),
    );
  }
  const mailMeta: MailTemplateMeta = meta.meta;
  const editedResources =
    input.content === undefined ? undefined : await loadEditedRowResources(ctx, user, input);
  let rendered: Awaited<ReturnType<ReturnType<typeof createTemplateMailRenderer>>>;
  try {
    rendered = await createTemplateMailRenderer(
      ctx.db,
      ctx.registry,
      user.tenantId,
      ctx.config,
    )({
      slug: input.slug,
      locale: input.locale,
      variables: sampleValues,
      draft: {
        content,
        meta: mailMeta,
        variableSchema,
        ...(editedResources !== undefined && { linkedResources: editedResources }),
      },
    });
  } catch (e) {
    return toRenderFailure(e);
  }

  const mailAttachments = rendered.attachments ?? [];
  const inline = mailAttachments.filter((ref) => ref.kind === "inline");
  const { attachments, missing: missingAttachments } = await describeAttachments(
    ctx,
    mailAttachments,
  );
  const displayHtml = await buildDisplayHtml(
    rendered.html,
    inline,
    createEmailAttachmentReader(ctx.db, ctx.registry, user.tenantId, ctx.config, (tenantId) =>
      fileContextForTenant(ctx, ctx.user.tenantId, tenantId),
    ),
  );
  return {
    ok: true,
    mailAttachments,
    sender: {
      ...(rendered.fromName !== undefined && { fromName: rendered.fromName }),
      ...(rendered.replyTo !== undefined && { replyTo: rendered.replyTo }),
    },
    preview: {
      kind: "mail",
      subject: rendered.subject,
      previewText: rendered.previewText ?? null,
      html: rendered.html,
      displayHtml,
      text: rendered.text,
      attachments,
      layout: null,
      mailLayout:
        rendered.layout === undefined
          ? null
          : {
              slug: mailMeta.layoutSlug ?? DEFAULT_MAIL_LAYOUT_SLUG,
              scope: rendered.layout.scope,
              version: rendered.layout.templateVersion,
            },
      sampleValues,
      checks: mailPreviewChecks({
        content,
        rendered,
        attachments,
        missingAttachments,
        missingPlaceholders: validation.missingRequired,
      }),
      validation,
    },
  };
}

// Renders a draft (or, without content, the stored template) with sample values, going through
// the same write gates and the same mail renderer as a real send. Nothing is stored or sent.
export async function renderTemplatePreview(
  ctx: HandlerContext,
  user: SessionUser,
  input: TemplatePreviewInput,
): Promise<TemplatePreviewOutcome> {
  const draftSource = await resolveDraftSource(ctx, user, input);
  if (draftSource === null) return failed(new NotFoundError("template-resource", input.slug));
  const { response: validation, evaluation } = await validateTemplateDraft(ctx, user, {
    slug: input.slug,
    kind: input.kind,
    contentFormat: "html",
    content: draftSource.content,
    meta: draftSource.meta,
    variableSchema: draftSource.variableSchema,
    locale: input.locale,
    scope: "tenant",
  });
  if (!evaluation.ok) return failed(new ValidationError({ fields: [...evaluation.issues] }));

  const content = evaluation.content ?? "";
  const meta = parseTemplateMeta(input.kind, parseStoredJson(evaluation.metaJson));
  const exampleValues = sampleValuesFor(validation.variables, labelTextFor(ctx, input.locale));
  let sampleValues = exampleValues;
  if (input.variables !== undefined) {
    const overrides = z.object({
      variables: templateVariablesToZod(validation.variables).partial().strict(),
    });
    const checked = overrides.safeParse({ variables: input.variables });
    if (!checked.success) return failed(validationErrorFromZod(checked.error));
    // Original values, not the parse result: parsing would strip keys inside list rows.
    sampleValues = { ...exampleValues, ...input.variables };
  }

  const previewArgs: PreviewArgs = {
    input,
    content,
    meta,
    variableSchema: draftSource.variableSchema,
    sampleValues,
    validation,
  };
  return input.kind === "document-pdf"
    ? renderDocumentPreview(ctx, user, previewArgs)
    : renderMailPreview(ctx, user, previewArgs);
}
