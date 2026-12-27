import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { Translate } from "@cosmicdrift/kumiko-renderer/headless";
import { CollapsibleSection } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useMemo, useState } from "react";
import { type EditorVocabulary, MailEditCenter, MailPreviewTextLine } from "./mail-edit-center.tsx";
import { type MailEditorBodyProps, withSampleValues } from "./mail-editor-logic.ts";
import type { MailEditorModel } from "./mail-editor-model.ts";
import {
  PlaceholderSection,
  ResourceSection,
  SystemPlaceholderSection,
} from "./mail-left-rail.tsx";
import { MissingLocaleCanvas } from "./mail-missing-locale.tsx";
import { languageName, MailOriginBar } from "./mail-origin-bar.tsx";
import { PdfLinkModal } from "./mail-pdf-link-modal.tsx";
import { renderMailPreview } from "./mail-preview-render.tsx";
import {
  AttachmentSection,
  ChromeSection,
  PropertiesSection,
  UsageSection,
} from "./mail-right-rail.tsx";
import type { PickedValues } from "./mail-types.ts";
import { UploadModal } from "./mail-upload-modal.tsx";
import { VersionsSection } from "./mail-versions.tsx";

type Banner = ReturnType<typeof usePrimitives>["Banner"];

function LocaleField({
  props,
  m,
}: {
  readonly props: MailEditorBodyProps;
  readonly m: MailEditorModel;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input, Text } = usePrimitives();
  return (
    <div className="space-y-1">
      <div className="max-w-56">
        <Field id="mail-locale" label={t("documentDesigner.mail.language.label")}>
          <Input
            kind="select"
            id="mail-locale"
            name="mail-locale"
            value={props.locale}
            onChange={(next) => {
              if (next !== "" && next !== props.locale) m.leave({ kind: "locale", locale: next });
            }}
            display="dropdown"
            options={props.locales.map((locale) => ({
              value: locale,
              label: languageName(t, locale),
            }))}
          />
        </Field>
      </div>
      {!m.locked && (
        <Text variant="muted" testId="mail-language-scope">
          {t("documentDesigner.mail.language.scope", { language: languageName(t, props.locale) })}
        </Text>
      )}
    </div>
  );
}

export function renderMailBanners(Banner: Banner, t: Translate, m: MailEditorModel): ReactNode {
  const { testMail } = m.services;
  const { resetError, resourceError } = m.ui;
  return (
    <>
      {testMail.state.kind === "sent" && (
        <Banner variant="primary" testId="mail-test-sent">
          {t("documentDesigner.mail.testMail.sent", { subject: testMail.state.subject })}
        </Banner>
      )}
      {testMail.state.kind === "error" && (
        <Banner variant="error" testId="mail-test-error">
          {testMail.state.text}
        </Banner>
      )}
      {resetError !== null && (
        <Banner variant="error" testId="mail-reset-error">
          {resetError}
        </Banner>
      )}
      {resourceError !== null && (
        <Banner variant="error" testId="mail-resource-error">
          {resourceError}
        </Banner>
      )}
    </>
  );
}

function renderPlaceholdersAndFiles(m: MailEditorModel): ReactNode {
  const { insert, filesAvailable } = m.services;
  const { setUploadOpen, setDialog } = m.ui;
  return (
    <>
      <PlaceholderSection validation={m.railValidation} onInsert={insert.insertPlaceholder} />
      <SystemPlaceholderSection validation={m.railValidation} onInsert={insert.insertPlaceholder} />
      <ResourceSection
        resources={m.resources}
        pdfTitles={m.pdfTitles}
        canUpload={m.uploadTemplateId !== null}
        filesAvailable={filesAvailable}
        onUpload={() => setUploadOpen(true)}
        onInsert={insert.insertResource}
        onRemove={(key) => setDialog({ kind: "remove", key })}
      />
    </>
  );
}

function renderCenterCanvas(
  props: MailEditorBodyProps,
  m: MailEditorModel,
  vocabulary: EditorVocabulary,
  blockToolsHost: HTMLElement | null,
): ReactNode {
  if (m.locked) {
    return (
      <MissingLocaleCanvas
        slug={props.slug}
        locale={props.locale}
        fallbackLocale={props.fallbackLocale}
        copyScope={props.isSystemAdmin ? "system" : "tenant"}
        onCreateBlank={() => m.ui.setCreating(true)}
        onCopied={() => void props.onReload()}
      />
    );
  }
  return (
    <MailEditCenter
      key={m.ui.editorEpoch}
      draft={m.ui.draft}
      vocabulary={vocabulary}
      resourcePreviews={m.resourcePreviews}
      insert={m.services.insert}
      readOnly={false}
      fieldErrors={m.fieldErrors}
      blockToolsHost={blockToolsHost}
      onChange={m.update}
    />
  );
}

export function renderMailOrigin(props: MailEditorBodyProps, m: MailEditorModel): ReactNode {
  return (
    <MailOriginBar
      row={props.row}
      systemVersion={props.systemVersion}
      locale={props.locale}
      isSystemAdmin={props.isSystemAdmin}
      creating={m.ui.creating}
      onReload={() => {
        m.ui.setResetError(null);
        void props.onReload();
      }}
      onResetError={m.ui.setResetError}
    />
  );
}

function renderSettings(
  props: MailEditorBodyProps,
  m: MailEditorModel,
  vocabulary: EditorVocabulary,
): ReactNode {
  const { row } = props;
  return (
    <>
      {row !== null && renderMailOrigin(props, m)}
      {!m.locked && (
        <MailPreviewTextLine
          key={m.ui.editorEpoch}
          draft={m.ui.draft}
          vocabulary={vocabulary}
          insert={m.services.insert}
          error={m.fieldErrors.previewText}
          onChange={m.update}
        />
      )}
      <PropertiesSection
        slug={props.slug}
        draft={m.ui.draft}
        layouts={m.services.layouts.rows}
        onChange={m.update}
      />
      <ChromeSection
        draft={m.ui.draft}
        vocabulary={m.vocabulary}
        insert={m.services.insert}
        onChange={m.update}
      />
      <AttachmentSection
        attachments={m.attachments}
        pdfTitles={m.pdfTitles}
        canEdit={m.uploadTemplateId !== null}
        onAddPdf={() => m.ui.setPdfOpen(true)}
        onRemove={(key) => m.ui.setDialog({ kind: "remove", key })}
      />
      {renderPlaceholdersAndFiles(m)}
      <UsageSection slug={props.slug} />
      {/* The history query only reloads on mount, and saving no longer remounts the editor. */}
      <VersionsSection
        key={row?.version}
        rowId={row?.id ?? null}
        currentVersion={row?.version ?? 0}
        currentStatus={row?.status ?? "draft"}
      />
    </>
  );
}

// Narrow windows stack the preview below the text.
export function MailEditColumns({
  props,
  m,
}: {
  readonly props: MailEditorBodyProps;
  readonly m: MailEditorModel;
}): ReactNode {
  const t = useTranslation();
  const [blockToolsHost, setBlockToolsHost] = useState<HTMLElement | null>(null);
  // Kept while a new preview loads: a chip that changes its text rebuilds the editor around it.
  const [samples, setSamples] = useState<PickedValues | null>(null);
  const { vocabulary: names, validation } = m;
  const vocabulary = useMemo(
    () => withSampleValues(t, names, validation, samples, props.locale),
    [t, names, validation, samples, props.locale],
  );
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 content-start overflow-y-auto bg-background lg:grid-cols-2 lg:grid-rows-1 lg:overflow-hidden">
      <div className="min-w-0 space-y-4 p-4 lg:min-h-0 lg:overflow-y-auto lg:pr-2">
        <div className="space-y-5 rounded-xl border bg-card p-4 sm:p-5">
          {props.locales.length > 1 && <LocaleField props={props} m={m} />}
          {renderCenterCanvas(props, m, vocabulary, blockToolsHost)}
        </div>
        <CollapsibleSection
          title={t("documentDesigner.mail.more.title")}
          testId="mail-more"
          defaultOpen={props.moreOpen}
          onOpenChange={props.onMoreOpenChange}
        >
          <div ref={setBlockToolsHost} />
          {renderSettings(props, m, vocabulary)}
        </CollapsibleSection>
      </div>
      {!m.locked && (
        <div className="min-w-0 p-4 lg:min-h-0 lg:overflow-y-auto lg:pl-2">
          {renderMailPreview(props, m, setSamples)}
        </div>
      )}
    </div>
  );
}

export function renderMailModals(props: MailEditorBodyProps, m: MailEditorModel): ReactNode {
  const { uploadTemplateId, takenKeys } = m;
  if (uploadTemplateId === null) return false; // skip: only tenant rows accept uploads
  const { insert, pdfTemplates } = m.services;
  return (
    <>
      <UploadModal
        open={m.ui.uploadOpen}
        onOpenChange={m.ui.setUploadOpen}
        target={{
          templateId: uploadTemplateId,
          takenKeys,
          onUploaded: (uploaded) => {
            if (uploaded.purpose === "image") insert.insertResource(uploaded.key);
            void props.onRefreshRow();
          },
        }}
      />
      <PdfLinkModal
        open={m.ui.pdfOpen}
        onOpenChange={m.ui.setPdfOpen}
        templates={pdfTemplates.rows}
        variableLabels={m.vocabulary.labels}
        templateId={uploadTemplateId}
        takenKeys={takenKeys}
        onLinked={() => void props.onRefreshRow()}
      />
    </>
  );
}
