// @runtime client

export const TEMPLATE_RECORD_PREVIEW_FEATURE_NAME = "template-record-preview";

export const TemplateRecordPreviewQueries = {
  records: "template-record-preview:query:records",
  recordVariables: "template-record-preview:query:record-variables",
  previewRecord: "template-record-preview:query:preview-record",
} as const;

export const TEMPLATE_PREVIEW_RECORD_LIMIT = 20;
export const TEMPLATE_PREVIEW_SEARCH_MAX_LENGTH = 100;
export const TEMPLATE_PREVIEW_KINDS = ["mail", "document-pdf"] as const;

export type TemplatePreviewKind = (typeof TEMPLATE_PREVIEW_KINDS)[number];

export type TemplateRecordOption = { readonly id: string; readonly label: string };

export type TemplateRecordsResult =
  | { readonly mapped: false }
  | {
      readonly mapped: true;
      readonly entity: string;
      readonly records: readonly TemplateRecordOption[];
    };

export const TemplateRecordPreviewKeys = {
  pick: "template-record-preview.pick",
  searchLabel: "template-record-preview.search",
  unmapped: "template-record-preview.unmapped",
  empty: "template-record-preview.empty",
  loading: "template-record-preview.loading",
  loadFailed: "template-record-preview.loadFailed",
  previewFailed: "template-record-preview.previewFailed",
} as const;

export const UNMAPPED_TEMPLATE_ERROR_KEY = "template-record-preview.errors.unmapped";
