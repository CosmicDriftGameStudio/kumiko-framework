import {
  DocumentContentEditor,
  type DocumentResourcePreview,
  MAIL_DOCUMENT_BLOCKS,
  PlaceholderLineEditor,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import type { MailMetaField } from "./mail-footer.ts";
import type { MailDraft } from "./mail-types.ts";
import type { InsertTargets } from "./use-insert-targets.ts";

// Covers the padding of the editor's grey canvas: the text sits in a plain field, not on a sheet.
const renderMailPaper = (editable: ReactNode): ReactNode => (
  <div className="-mx-8 -my-6 min-h-[320px] bg-card px-4 py-4">{editable}</div>
);

export type EditorVocabulary = {
  readonly names: readonly string[];
  readonly labels: Readonly<Record<string, string>>;
  readonly system: readonly string[];
  readonly dates: readonly string[];
};

function MetaLine({
  id,
  label,
  testId,
  error,
  onFocusCapture,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly testId: string;
  readonly error: string | undefined;
  readonly onFocusCapture: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const { Field } = usePrimitives();
  return (
    <div className="min-w-0 space-y-1" data-testid={testId} onFocusCapture={onFocusCapture}>
      <Field id={id} label={label}>
        {children}
      </Field>
      {error !== undefined && (
        <p className="text-xs text-status-bad" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function MailPreviewTextLine({
  draft,
  vocabulary,
  insert,
  error,
  onChange,
}: {
  readonly draft: MailDraft;
  readonly vocabulary: EditorVocabulary;
  readonly insert: InsertTargets;
  readonly error: string | undefined;
  readonly onChange: (patch: Partial<MailDraft>) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <MetaLine
      id="mail-preview-text"
      label={t("documentDesigner.mail.meta.previewText")}
      testId="mail-meta-preview-text"
      error={error}
      onFocusCapture={insert.markFocused("previewText")}
    >
      <PlaceholderLineEditor
        id="mail-preview-text"
        value={draft.previewText}
        onChange={(previewText) => onChange({ previewText })}
        variableLabels={vocabulary.labels}
        systemVariables={vocabulary.system}
        placeholder={t("documentDesigner.mail.meta.previewTextPlaceholder")}
        onEditorReady={insert.register("previewText")}
        aria-label={t("documentDesigner.mail.meta.previewText")}
      />
    </MetaLine>
  );
}

export function MailEditCenter({
  draft,
  vocabulary,
  resourcePreviews,
  insert,
  readOnly,
  fieldErrors,
  blockToolsHost,
  onChange,
}: {
  readonly draft: MailDraft;
  readonly vocabulary: EditorVocabulary;
  readonly resourcePreviews: Readonly<Record<string, DocumentResourcePreview>>;
  readonly insert: InsertTargets;
  readonly readOnly: boolean;
  readonly fieldErrors: Partial<Record<MailMetaField, string>>;
  readonly blockToolsHost: HTMLElement | null;
  readonly onChange: (patch: Partial<MailDraft>) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="mail-editor-center">
      <MetaLine
        id="mail-subject"
        label={t("documentDesigner.mail.meta.subject")}
        testId="mail-meta-subject"
        error={fieldErrors.subject}
        onFocusCapture={insert.markFocused("subject")}
      >
        <PlaceholderLineEditor
          id="mail-subject"
          value={draft.subject}
          onChange={(subject) => onChange({ subject })}
          variableLabels={vocabulary.labels}
          systemVariables={vocabulary.system}
          readOnly={readOnly}
          onEditorReady={insert.register("subject")}
          aria-label={t("documentDesigner.mail.meta.subject")}
        />
      </MetaLine>
      {/* No Field here: it would name every control of the editor's toolbar after this label. */}
      <div
        className="min-w-0 space-y-2"
        onFocusCapture={insert.markFocused("body")}
        data-testid="mail-content"
      >
        <span className="block text-[13px] font-medium">
          {t("documentDesigner.mail.meta.body")}
        </span>
        <div className="overflow-hidden rounded-md border border-input focus-within:ring-2 focus-within:ring-ring">
          <DocumentContentEditor
            id="mail-body"
            value={draft.body}
            onChange={(body) => onChange({ body })}
            variables={vocabulary.names}
            readOnly={readOnly}
            blocks={MAIL_DOCUMENT_BLOCKS}
            variableLabels={vocabulary.labels}
            systemVariables={vocabulary.system}
            dateVariables={vocabulary.dates}
            resourcePreviews={resourcePreviews}
            chrome="canvas"
            renderPaper={renderMailPaper}
            blockToolsHost={blockToolsHost}
            onEditorReady={insert.register("body")}
          />
        </div>
      </div>
      <MetaLine
        id="mail-footer-note"
        label={t("documentDesigner.mail.chrome.footerNote")}
        testId="mail-footer-note"
        error={undefined}
        onFocusCapture={insert.markFocused("footerNote")}
      >
        <PlaceholderLineEditor
          id="mail-footer-note"
          value={draft.footerNote}
          onChange={(footerNote) => onChange({ footerNote })}
          variableLabels={vocabulary.labels}
          systemVariables={vocabulary.system}
          readOnly={readOnly}
          placeholder={t("documentDesigner.mail.chrome.footerNotePlaceholder")}
          onEditorReady={insert.register("footerNote")}
          aria-label={t("documentDesigner.mail.chrome.footerNote")}
        />
      </MetaLine>
    </div>
  );
}
