import type { ReactNode } from "react";
import type { MailEditorBodyProps } from "./mail-editor-logic.ts";
import { previewPayload } from "./mail-editor-logic.ts";
import type { MailEditorModel } from "./mail-editor-model.ts";
import { MailPreviewMode } from "./mail-preview.tsx";
import type { PickedValues } from "./mail-types.ts";

export function renderMailPreview(
  props: MailEditorBodyProps,
  m: MailEditorModel,
  onSamples: (samples: PickedValues) => void,
): ReactNode {
  const { ui, services } = m;
  const { testMail } = services;
  return (
    <MailPreviewMode
      resourcesKey={JSON.stringify(props.row?.linkedResources ?? null)}
      payload={previewPayload({
        slug: props.slug,
        locale: props.locale,
        settled: ui.settled,
        variableSchema: m.variableSchema,
        pickedVariables: m.pickedVariables,
      })}
      picked={m.picked}
      onPick={m.setPicked}
      onSamples={onSamples}
      validation={m.validation}
      slug={props.slug}
      locale={props.locale}
      fromName={ui.settled.senderName}
      own={services.own}
      testMail={{
        availability: testMail.availability,
        pending: testMail.pending,
        onSend: m.sendTestMail,
        includeAttachments: ui.includeAttachments,
        onIncludeAttachments: ui.setIncludeAttachments,
        prefixSubject: ui.prefixSubject,
        onPrefixSubject: ui.setPrefixSubject,
      }}
    />
  );
}
