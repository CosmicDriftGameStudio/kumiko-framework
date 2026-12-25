// @runtime client

export const TEMPLATE_IMPORT_FEATURE_NAME = "ai-agent-template-import";

export const TemplateImportQueries = {
  attachmentPages: `${TEMPLATE_IMPORT_FEATURE_NAME}:query:attachment-pages`,
  attachmentPreview: `${TEMPLATE_IMPORT_FEATURE_NAME}:query:attachment-preview`,
  importResult: `${TEMPLATE_IMPORT_FEATURE_NAME}:query:import-result`,
} as const;

// The template-resolver web barrel pulls in the editor; the result card needs only these two names.
export const TemplateImportDraftQueries = {
  findTemplate: "template-resolver:query:find-by-id",
  previewPng: "renderer-puppeteer-client:query:preview-png",
} as const;

export const TEMPLATE_IMPORT_CLIENT_ACTION = "ai-agent:import-template";

export const TEMPLATE_IMPORT_MAX_RESULT_LINES = 30;
export const TEMPLATE_IMPORT_MAX_RESULT_LINE_LENGTH = 200;

export const TEMPLATE_IMPORT_INVALID_REQUEST_KEY = "ai-agent:ui.templateImportInvalidRequest";

export const TemplateImportWrites = {
  attachmentImage: `${TEMPLATE_IMPORT_FEATURE_NAME}:write:attachment-image`,
} as const;

/** The tools whose `attachment` input names an attachment by label; the stream and the approve dispatcher turn it into the id. */
export const TEMPLATE_IMPORT_ATTACHMENT_QNS: readonly string[] = [
  TemplateImportQueries.attachmentPages,
  TemplateImportQueries.importResult,
  TemplateImportWrites.attachmentImage,
];

export const TEMPLATE_IMPORT_MAX_PDF_BYTES = 10 * 1024 * 1024;

export const TemplateImportReasons = {
  notPdf: "not_pdf",
  pdfTooLarge: "pdf_too_large",
  notImage: "not_image",
  imageNotFound: "image_not_found",
  cropOutsidePage: "crop_outside_page",
} as const;

export const TemplateImportErrorKeys = {
  notPdf: "ai-agent-template-import.errors.not_pdf",
  pdfTooLarge: "ai-agent-template-import.errors.pdf_too_large",
  notImage: "ai-agent-template-import.errors.not_image",
  imageNotFound: "ai-agent-template-import.errors.image_not_found",
  cropOutsidePage: "ai-agent-template-import.errors.crop_outside_page",
} as const;
