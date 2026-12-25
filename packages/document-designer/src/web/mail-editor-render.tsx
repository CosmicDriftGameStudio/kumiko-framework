import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { Translate } from "@cosmicdrift/kumiko-renderer/headless";
import { CollapsibleSection } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { EditorLocaleSwitch } from "./editor-header.tsx";
import { MailEditCenter, MailPreviewTextLine } from "./mail-edit-center.tsx";
import type { MailEditorBodyProps } from "./mail-editor-logic.ts";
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
import { UploadModal } from "./mail-upload-modal.tsx";
import { VersionsSection } from "./mail-versions.tsx";

type Banner = ReturnType<typeof usePrimitives>["Banner"];

function renderLocaleSwitch(props: MailEditorBodyProps, m: MailEditorModel): ReactNode {
  return (
    <EditorLocaleSwitch
      testIdPrefix="mail"
      locales={props.locales}
      locale={props.locale}
      onLocale={(next) => m.leave({ kind: "locale", locale: next })}
    />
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
      vocabulary={m.vocabulary}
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

function renderSettings(props: MailEditorBodyProps, m: MailEditorModel): ReactNode {
  const { row } = props;
  return (
    <>
      {row !== null && renderMailOrigin(props, m)}
      <MailPreviewTextLine
        key={m.ui.editorEpoch}
        draft={m.ui.draft}
        vocabulary={m.vocabulary}
        insert={m.services.insert}
        error={m.fieldErrors.previewText}
        onChange={m.update}
      />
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
      <VersionsSection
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
  const { Text } = usePrimitives();
  const [blockToolsHost, setBlockToolsHost] = useState<HTMLElement | null>(null);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 content-start overflow-y-auto lg:grid-cols-2 lg:grid-rows-1 lg:overflow-hidden">
      <div className="min-w-0 space-y-3 bg-muted p-3 lg:min-h-0 lg:overflow-y-auto">
        {props.locales.length > 1 && (
          <div className="flex flex-wrap items-center gap-3">
            {renderLocaleSwitch(props, m)}
            {!m.locked && (
              <Text variant="muted" testId="mail-language-scope">
                {t("documentDesigner.mail.language.scope", {
                  language: languageName(t, props.locale),
                })}
              </Text>
            )}
          </div>
        )}
        {renderCenterCanvas(props, m, blockToolsHost)}
        <CollapsibleSection
          title={t("documentDesigner.mail.more.title")}
          testId="mail-more"
          defaultOpen={props.moreOpen}
          onOpenChange={props.onMoreOpenChange}
        >
          <div ref={setBlockToolsHost} />
          {renderSettings(props, m)}
        </CollapsibleSection>
      </div>
      {!m.locked && (
        <div className="min-w-0 border-t bg-background lg:min-h-0 lg:overflow-y-auto lg:border-t-0 lg:border-l">
          {renderMailPreview(props, m)}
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
