export { isResourceImageContentType } from "../shared/index.ts";
export {
  createTemplateResolverApi,
  type ResolveRequest,
  requireTemplateResolver,
  TemplateNotFoundError,
  type TemplateResolverApi,
  type TemplateResource,
} from "./api.ts";
export {
  type CompileDocumentBodyOptions,
  collectDocumentImageVariables,
  collectDocumentResourceKeys,
  compileDocumentBodyToHandlebars,
  type DocumentImageEntry,
  type DocumentImageValue,
  type DocumentRecordImage,
  documentImageEntriesOf,
  toResourceDataUri,
} from "./compile-document-body.ts";
export {
  flattenAddressSenderLine,
  flattenFramesForPreview,
  readTopLevelFrames,
} from "./document-frames.ts";
export { allowedBlocksFor } from "./document-op-blocks.ts";
export {
  applyDocumentOps,
  type DocumentBlock,
  type DocumentOp,
  documentBlocksOf,
  documentOpsSchema,
} from "./document-ops.ts";
export {
  type DocumentViolation,
  type DocumentViolationCode,
  documentViolationsToFieldIssues,
  flattenParagraphsToLineBreaks,
  parseDocumentJson,
  type SanitizeBodyResult,
  type SanitizeHtmlResult,
  sanitizeDocumentHtml,
  sanitizeTemplateBody,
  serializeDocumentJson,
} from "./document-sanitizer.ts";
export { createTemplateResolverFeature, type TemplateResolverOptions } from "./feature.ts";
export type { DocumentBase } from "./handlers/document-base.ts";
export type { LayoutSourceResponse, LayoutSourceRow } from "./handlers/layout-source.query.ts";
export type {
  OverviewKindGroup,
  OverviewOrigin,
  OverviewResponse,
  OverviewRow,
  OverviewUsage,
} from "./handlers/overview.query.ts";
export type { SendTestStatus } from "./handlers/send-test-status.query.ts";
export { localeSchema } from "./handlers/shared.ts";
export {
  companyConfigKey,
  defaultPdfLayoutSlug,
  effectivePdfLayout,
  readTenantConfigText,
  resolveDefaultPdfLayout,
} from "./handlers/tenant-settings.ts";
export type { PdfLayoutUser } from "./handlers/usage.query.ts";
export type { VariantSummary } from "./handlers/variants.query.ts";
export {
  isHexColor,
  type MailLayoutAppearance,
  mailLayoutAppearance,
} from "./layout-appearance.ts";
export {
  type LayoutRegions,
  readLayoutRegions,
  type SanitizeLayoutResult,
  sanitizeLayoutHtml,
} from "./layout-regions.ts";
export {
  fileAttachmentsOf,
  imageLinksOf,
  type LinkedResourceEntry,
  parseLinkedResourceEntries,
  pdfAttachmentLinksOf,
  type TemplatePdfAttachmentLink,
  templatePdfAttachmentLinkSchema,
} from "./linked-resources.ts";
export { prepareDocumentForPrint } from "./print-document.ts";
export { mapRecordToVariables } from "./record-mapping.ts";
export {
  type PreparedTemplateImage,
  prepareTemplateResourceBeforeTransaction,
  readTemplateResourceMaxBytes,
  type StoredTemplateResource,
  storePreparedTemplateResource,
} from "./store-template-resource.ts";
export { resolveTrustedLayout, revalidateStoredTemplateBody } from "./stored-template-body.ts";
export {
  type TemplateResourceRow,
  templateResourceEntity,
  templateResourcesTable,
} from "./table.ts";
export { type TemplateBundle, templateBundleSchema } from "./template-bundle.ts";
export type { TemplateDeliveryPolicy } from "./template-delivery-policy.ts";
export {
  diffTemplateBlocks,
  splitTemplateBlocks,
  type TemplateDiffBlock,
} from "./template-diff.ts";
export type { ActiveInfo } from "./template-draft.ts";
export {
  type TemplateEditPolicy,
  type TenantEditableTemplate,
  templateEditAccess,
} from "./template-edit-policy.ts";
export {
  isMailTemplateMeta,
  type LayoutTemplateMeta,
  MAIL_CATEGORIES,
  MAIL_TONES,
  type MailCategory,
  type MailLayoutMeta,
  type MailTemplateMeta,
  type MailTone,
  type PdfLayoutMeta,
  type PdfTemplateMeta,
  parseTemplateMeta,
  pdfAttachmentFileNamePatternSchema,
  readMailLayoutMeta,
  readPdfLayoutMeta,
  readPdfTemplateMeta,
  type TemplateMeta,
  type TemplateMetaIssue,
  type TemplateMetaResult,
  templateSlugSchema,
} from "./template-meta.ts";
export type { TemplatePreview } from "./template-preview.ts";
export { type DocumentDraftOutcome, evaluateDocumentDraft } from "./template-preview.ts";
export { readTemplateResource, type TemplateResourceFile } from "./template-resources.ts";
export { isSystemOnlyTemplate } from "./template-system-only.ts";
export { collectTemplateUsage, type TemplateUsageEntry } from "./template-usage.ts";
export {
  hasPlaceholderProblems,
  resolveTemplateVariables,
  SYSTEM_PLACEHOLDERS,
  systemPlaceholdersFor,
  type TemplateValidation,
  validateTemplatePlaceholders,
} from "./template-validation.ts";
export {
  isVariantSlugOf,
  readVariantOf,
  VARIANT_NAME_MAX_LENGTH,
  VARIANT_UNKNOWN_REASON,
  variantNameSchema,
  variantSlug,
} from "./template-variants.ts";
export {
  type UserContentEntryRow,
  userContentEntriesTable,
  userContentEntryEntity,
} from "./user-content-table.ts";
export {
  COMPANY_PLACEHOLDERS,
  CONTENT_FORMATS,
  type ContentFormat,
  DEFAULT_MAIL_LAYOUT_SLUG,
  DEFAULT_PDF_LAYOUT_SLUG,
  DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY,
  DOCUMENT_HTML_KINDS,
  type DocumentHtmlKind,
  FALLBACK_LOCALE,
  isFoldMarkPaper,
  NON_RENDER_KINDS,
  type NonRenderKind,
  PDF_CORNER_MARK_INSET_MM,
  PDF_CORNER_MARK_LEG_MM,
  PDF_DEFAULT_FONT_SIZE_PT,
  PDF_DEFAULT_MARGIN_MM,
  PDF_FOLD_MARK_LENGTH_MM,
  PDF_FOLD_MARK_POSITIONS_MM,
  PDF_FOLD_MARKS,
  PDF_FOOTER_MARGIN_MM,
  PDF_HEADER_MARGIN_MM,
  PDF_ORIENTATIONS,
  PDF_PAGE_FORMATS,
  PDF_PUNCH_MARK_LENGTH_MM,
  PDF_TABLE_STYLES,
  type PdfFoldMarks,
  type PdfOrientation,
  type PdfPageFormat,
  type PdfTableStyle,
  RENDER_KINDS,
  type RenderKind,
  SYSTEM_TENANT_ID,
  TEMPLATE_KINDS,
  TEMPLATE_SCOPES,
  TEMPLATE_STATUSES,
  TENANT_LAYOUT_SLUG_PREFIX,
  TEXT_BLOCK_KIND,
  type TemplateKind,
  type TemplateScope,
  type TemplateStatus,
  UPSERT_KINDS,
  type UpsertKind,
} from "./web/constants.ts";
export type { DocumentToolbarBlock } from "./web/document-blocks.ts";
export {
  DOCUMENT_FONT_LABELS,
  DOCUMENT_FONT_PRINT_STACKS,
  DOCUMENT_FONTS,
  type DocumentFont,
} from "./web/document-fonts.ts";
export type { DocumentFrameAttributes } from "./web/document-print-attributes.ts";
export {
  DOCUMENT_CONDITION_ATTRIBUTE,
  DOCUMENT_NODE_NAMES,
  DOCUMENT_TEXT_ALIGNMENTS,
  DocumentButton,
  DocumentCondition,
  DocumentDivider,
  DocumentLink,
  DocumentPageBreak,
  DocumentResource,
  DocumentTable,
  DocumentTableCell,
  DocumentTableHeader,
  DocumentTableRow,
  DocumentTextAlign,
  type DocumentTextAlignment,
  DocumentVariable,
  documentExtensions,
  isAllowedDocumentLinkHref,
  isAllowedDocumentUrlHref,
  isDocumentPlaceholderHref,
  isDocumentReferenceName,
  isDocumentResourceKey,
} from "./web/document-schema.ts";
export {
  addressParagraphCss,
  DOCUMENT_LINE_VARIABLE,
  documentLinePt,
  FRAME_FLOW_GAP_MM,
  PARAGRAPH_DEFAULT_LINE_HEIGHT,
  SENDER_LINE_SIZE_PT,
} from "./web/document-style-css.ts";
export {
  TEMPLATE_RESOLVER_FEATURE,
  TemplateResolverErrors,
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "./web/qualified-names.ts";
