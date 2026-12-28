import type { ActionFormMailto } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useRef, useState } from "react";
import type { FormValues } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { buildMailto } from "./mailto-href.ts";
import { renderErrorBanners } from "./render-edit-banners.tsx";
import { createFieldCellRenderer } from "./render-edit-field-grid.tsx";
import { rootFieldName } from "./render-edit-form-actions.tsx";
import type { RenderEditModel } from "./render-edit-render-model.ts";

function textValue(values: Readonly<Record<string, unknown>>, field: string): string {
  const value = values[field];
  return typeof value === "string" ? value : "";
}

function confirmFieldCells<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  names: readonly string[],
): { readonly cells: readonly ReactNode[]; readonly missing: boolean } {
  const cells: ReactNode[] = [];
  let missing = false;
  const values: Readonly<Record<string, unknown>> = model.engine.form.snapshot.values;
  for (const section of model.engine.sections.filteredSections) {
    if (section.kind !== "fields") continue;
    for (const field of section.fields) {
      if (!names.includes(field.field) || !field.visible) continue;
      const value = values[field.field];
      if (field.required && (value === undefined || value === null || value === "")) missing = true;
      cells.push(createFieldCellRenderer(model, section, 1, false, false)(field));
    }
  }
  return { cells, missing };
}

function missingMailtoReason<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  mailto: ActionFormMailto,
  typed: { to: string; subject: string; body: string; addressed: boolean },
  t: (key: string) => string,
): string | undefined {
  const reasonFor = (name: string, key: string): string => {
    const field = model.engine.sections.filteredSections
      .flatMap((section) => (section.kind === "fields" ? section.fields : []))
      .find((candidate) => candidate.field === name);
    return `${field?.label ?? name}: ${t(key)}`;
  };
  if (typed.to === "") return reasonFor(mailto.to, "kumiko.validation.required");
  if (!typed.addressed) return reasonFor(mailto.to, "kumiko.validation.invalid");
  if (typed.subject.trim() === "") return reasonFor(mailto.subject, "kumiko.validation.required");
  if (typed.body.trim() === "") return reasonFor(mailto.body, "kumiko.validation.required");
  return undefined;
}

// The dialog only draws `confirmFields` and the form banners; any other field error sits behind it.
function hasErrorBehindDialog(errorPaths: readonly string[], shown: readonly string[]): boolean {
  return errorPaths.some((path) => path !== "(root)" && !shown.includes(rootFieldName(path)));
}

/** Under the fields of a `mailto` form: says beforehand when the message is saved. */
export function renderMailtoNote<TValues extends FormValues, TCtx>({
  engine: { props, state },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  if (props.mailto === undefined || !footer.showSubmit) return null;
  const { Text } = state.primitives;
  return <Text variant="small">{state.translate("kumiko.mailto.savedOnConfirm")}</Text>;
}

/** The footer of a `mailto` form: open the mail program, copy the text, then save only after the
 *  user confirms the message is on its way. */
export function MailtoActions<TValues extends FormValues, TCtx>({
  model,
  mailto,
  disabled,
}: {
  readonly model: RenderEditModel<TValues, TCtx>;
  readonly mailto: ActionFormMailto;
  readonly disabled: boolean;
}): ReactNode {
  const { state, form, handleSubmit } = model.engine;
  const { Button, Link, CopyButton, Dialog, Text } = state.primitives;
  const t = useTranslation();
  const [asking, setAsking] = useState(form.mailtoDraft.opened);
  const refusedRef = useRef(false);
  const [bodyCopied, setBodyCopied] = useState<boolean | undefined>(undefined);
  const values: Readonly<Record<string, unknown>> = form.snapshot.values;
  const to = textValue(values, mailto.to).trim();
  const body = textValue(values, mailto.body);
  const subject = textValue(values, mailto.subject);
  const mail = buildMailto(to, subject, body);
  const ready = mail !== undefined && subject.trim() !== "" && body.trim() !== "" && !disabled;
  const confirm = confirmFieldCells(model, mailto.confirmFields ?? []);
  const openLabel = t("kumiko.mailto.open");
  // Not gated on `disabled`: an untouched form is disabled precisely because fields are missing.
  const blockedReason = missingMailtoReason(
    model,
    mailto,
    { to, subject, body, addressed: mail !== undefined },
    t,
  );

  return (
    <>
      <CopyButton
        text={body}
        label={t("kumiko.mailto.copy")}
        copiedLabel={t("kumiko.mailto.copied")}
        variant="ghost"
        testId="render-edit-mailto-copy"
      />
      {ready ? (
        <Link
          href={mail.href}
          variant="button"
          {...(!mail.bodyIncluded && { copyOnFollow: body })}
          onFollow={(copied) => {
            setBodyCopied(mail.bodyIncluded ? undefined : copied);
            setAsking(true);
            form.mailtoDraft.setOpened(true);
          }}
          testId="render-edit-mailto-open"
        >
          {openLabel}
        </Link>
      ) : (
        <>
          <Button type="button" disabled testId="render-edit-mailto-open">
            {openLabel}
          </Button>
          {blockedReason !== undefined && <Text variant="small">{blockedReason}</Text>}
        </>
      )}
      {asking && (
        <Dialog
          open
          onOpenChange={(open) => {
            // The dialog closes itself after confirming; a refused save must stay in sight.
            if (!open && refusedRef.current) {
              refusedRef.current = false;
              return;
            }
            setAsking(open);
            if (!open) form.mailtoDraft.setOpened(false);
          }}
          title={t("kumiko.mailto.sentQuestion")}
          description={t("kumiko.mailto.recipient", { address: to })}
          confirmLabel={t("kumiko.mailto.sent")}
          cancelLabel={t("kumiko.mailto.backToText")}
          confirmDisabled={confirm.missing}
          onConfirm={async () => {
            await handleSubmit();
            const { isDirty, errors } = form.controller.getSnapshot();
            refusedRef.current =
              isDirty && !hasErrorBehindDialog(Object.keys(errors), mailto.confirmFields ?? []);
          }}
          testId="render-edit-mailto-confirm"
        >
          {bodyCopied !== undefined && (
            <Text variant="small" announce testId="render-edit-mailto-long">
              {t(bodyCopied ? "kumiko.mailto.longCopied" : "kumiko.mailto.longNotCopied")}
            </Text>
          )}
          {renderErrorBanners(model)}
          {confirm.cells}
        </Dialog>
      )}
    </>
  );
}
