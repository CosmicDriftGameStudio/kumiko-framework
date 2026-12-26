import { PreviewPane, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { CollapsibleSection, ModeSwitch } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import {
  isMailPreview,
  MailPreviewViewContext,
  type PreviewFormat,
  type PreviewWidth,
} from "./mail-preview-renderer.tsx";
import { PreviewSide, type TestMailControls, TestMailSend } from "./mail-preview-side.tsx";
import type { MailPreview, MailValidation, PickedValues } from "./mail-types.ts";
import type { OwnAddress } from "./use-own-address.ts";

export type PreviewPayload = {
  readonly slug: string;
  readonly kind: "mail";
  readonly locale: string;
  readonly content: string;
  readonly meta: Readonly<Record<string, unknown>>;
  readonly variableSchema: unknown;
  readonly variables?: PickedValues;
};

function layoutText(
  t: (key: string, params?: Readonly<Record<string, unknown>>) => string,
  preview: MailPreview | null,
): string {
  return preview?.mailLayout == null
    ? t("documentDesigner.mail.preview.barPlain")
    : t("documentDesigner.mail.preview.bar", { version: preview.mailLayout.version });
}

export function MailPreviewMode({
  payload,
  validation,
  slug,
  locale,
  fromName,
  own,
  testMail,
  picked,
  onPick,
  onSamples,
  resourcesKey,
}: {
  readonly picked: PickedValues | null;
  readonly onPick: (values: PickedValues) => void;
  /** The example values the server put into the shown mail; must keep its identity. */
  readonly onSamples: (samples: PickedValues) => void;
  readonly payload: PreviewPayload;
  readonly validation: MailValidation | null;
  readonly slug: string;
  readonly locale: string;
  readonly fromName: string;
  readonly own: OwnAddress;
  readonly testMail: TestMailControls;
  /** The server reads attachments from the stored row, so the payload alone misses a changed one. */
  readonly resourcesKey: string;
}): ReactNode {
  const t = useTranslation();
  const [format, setFormat] = useState<PreviewFormat>("html");
  const [width, setWidth] = useState<PreviewWidth>("desktop");
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const onResult = useCallback(
    (result: unknown) => {
      const mail = isMailPreview(result) ? result : null;
      setPreview(mail);
      if (mail !== null) onSamples(mail.sampleValues);
    },
    [onSamples],
  );
  const view = useMemo(() => ({ format, width, fromName, own }), [format, width, fromName, own]);

  return (
    <div className="space-y-4">
      <div className="flex min-h-[720px] flex-col overflow-hidden rounded-xl border bg-muted">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-5 py-4">
          <h2 className="text-base font-semibold">{t("documentDesigner.mail.preview.title")}</h2>
          <div className="flex flex-col items-start gap-1">
            <TestMailSend testMail={testMail} />
          </div>
        </div>
        <MailPreviewViewContext.Provider value={view}>
          <PreviewPane
            key={resourcesKey}
            target="mail"
            content={payload.content}
            editFormat="document"
            variables={payload.variables ?? {}}
            subject={{
              kind: "template",
              templateKind: payload.kind,
              slug: payload.slug,
              locale: payload.locale,
              meta: payload.meta,
              variableSchema: payload.variableSchema,
            }}
            onResult={onResult}
          />
        </MailPreviewViewContext.Provider>
      </div>
      <CollapsibleSection
        title={t("documentDesigner.mail.more.preview")}
        testId="mail-more-preview"
      >
        <div className="flex flex-wrap items-center gap-3 pb-3">
          <ModeSwitch<PreviewFormat>
            value={format}
            onChange={setFormat}
            ariaLabel={t("documentDesigner.mail.preview.formatSwitch")}
            testId="mail-preview-format"
            options={[
              { value: "html", label: t("documentDesigner.mail.preview.html") },
              { value: "text", label: t("documentDesigner.mail.preview.text") },
            ]}
          />
          <ModeSwitch<PreviewWidth>
            value={width}
            onChange={setWidth}
            ariaLabel={t("documentDesigner.mail.preview.widthSwitch")}
            testId="mail-preview-width"
            options={[
              { value: "desktop", label: t("documentDesigner.mail.preview.desktop") },
              { value: "mobile", label: t("documentDesigner.mail.preview.mobile") },
            ]}
          />
          <span className="text-xs text-muted-foreground">{layoutText(t, preview)}</span>
        </div>
        <PreviewSide
          preview={preview}
          validation={validation}
          slug={slug}
          locale={locale}
          own={own}
          testMail={testMail}
          picked={picked}
          onPick={onPick}
        />
      </CollapsibleSection>
    </div>
  );
}
