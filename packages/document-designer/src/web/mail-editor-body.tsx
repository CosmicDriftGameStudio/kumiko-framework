import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { EditorHeader } from "./editor-header.tsx";
import { EditorFooter, EditorFrame } from "./editor-shell.tsx";
import { MailConfirmDialogs } from "./mail-dialogs.tsx";
import type { MailEditorBodyProps } from "./mail-editor-logic.ts";
import {
  MailEditColumns,
  renderMailBanners,
  renderMailModals,
  renderMailOrigin,
} from "./mail-editor-render.tsx";
import { useMailEditorState } from "./use-mail-editor-state.ts";

export type { MailEditorBodyProps } from "./mail-editor-logic.ts";
export { placeholderNames } from "./mail-editor-logic.ts";

export function MailEditorBody(props: MailEditorBodyProps): ReactNode {
  const { title, occasion, row } = props;
  const t = useTranslation();
  const { Banner, Text } = usePrimitives();
  const m = useMailEditorState(props, t);
  const { setDialog } = m.ui;
  const saveDraft = (): void => void m.saveAndReload(false);
  const publish = (): void => void m.saveAndReload(true);

  return (
    <EditorFrame testId="document-designer-mail-editor">
      <EditorHeader title={title} stored={null} />
      {occasion !== null && (
        <div className="border-b bg-background px-4 py-1">
          <Text variant="muted" testId="mail-occasion">
            {occasion}
          </Text>
        </div>
      )}
      {row === null && renderMailOrigin(props, m)}
      {renderMailBanners(Banner, t, m)}
      <MailEditColumns props={props} m={m} />
      {!m.locked && (
        <EditorFooter
          testIdPrefix="mail-editor"
          message={m.footer}
          saveError={m.services.persistence.error}
          modifiedAt={row?.modifiedAt ?? null}
          dirty={m.dirty}
          busy={m.busy}
          canSave={m.canSave}
          canPublish={m.canPublish}
          onDiscard={() => setDialog({ kind: "discard" })}
          onSave={saveDraft}
          saveLabel={t("documentDesigner.mail.leave.save")}
          onPublish={publish}
        />
      )}
      {renderMailModals(props, m)}
      <MailConfirmDialogs
        dialog={m.ui.dialog}
        onClose={() => setDialog({ kind: "none" })}
        onDiscard={() => {
          m.reset();
          setDialog({ kind: "none" });
        }}
        onRemove={m.removeResource}
        onLeaveSave={m.leaveSave}
        onLeaveDiscard={(target) => {
          setDialog({ kind: "none" });
          m.perform(target);
        }}
      />
    </EditorFrame>
  );
}
