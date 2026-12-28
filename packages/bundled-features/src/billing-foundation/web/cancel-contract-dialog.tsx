import {
  useLocale,
  useMutation,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { toInstant } from "@cosmicdrift/kumiko-renderer/headless";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { ContractTerminationDeclarationType, ContractTerminationKind } from "../events.ts";
import type { BillingEndedEffects } from "../types.ts";
import { BillingSheet } from "./billing-sheet.tsx";
import { contractTerminationReference, SubscriptionFoundationHandlers } from "./constants.ts";
import { EndedEffectsList } from "./ended-effects-list.tsx";

type TerminateContractReceipt = {
  readonly requestId: string;
  readonly receivedAtIso: string;
  readonly effectiveAtIso: string | null;
};

type Mode = "ordinary" | "extraordinary" | "withdrawal";

const DECLARATIONS: Readonly<
  Record<
    Mode,
    {
      readonly declarationType: ContractTerminationDeclarationType;
      readonly terminationKind: ContractTerminationKind;
    }
  >
> = {
  ordinary: { declarationType: "termination", terminationKind: "ordinary" },
  extraordinary: { declarationType: "termination", terminationKind: "extraordinary" },
  withdrawal: { declarationType: "withdrawal", terminationKind: "ordinary" },
};

export type CancelContractDialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onTerminated: () => void;
  readonly planName: string;
  readonly periodEndIso: string;
  /** What applies once the subscription ended (`catalog.endedNoteKey`). */
  readonly endedNoteKey?: string;
  /** The same as a list (`catalog.endedEffects`); shown instead of the note. */
  readonly endedEffects?: BillingEndedEffects;
  /** An open payment keeps the "nothing more is charged" sentence out. */
  readonly pastDue: boolean;
};

// biome-ignore lint/plugin: Uses usePrimitives().Drawer internally, name is a billing domain action, not a primitive reimplementation
export function CancelContractDialog({
  open,
  onOpenChange,
  onTerminated,
  planName,
  periodEndIso,
  endedNoteKey,
  endedEffects,
  pastDue,
}: CancelContractDialogProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Heading, Text, Field, Input, Button, Banner } = usePrimitives();
  const terminate = useMutation<TerminateContractReceipt>(
    SubscriptionFoundationHandlers.terminateContract,
  );
  const [mode, setMode] = useState<Mode>("ordinary");
  const [reason, setReason] = useState("");
  const [receipt, setReceipt] = useState<TerminateContractReceipt | null>(null);

  const reasonMissing = mode === "extraordinary" && reason.trim().length === 0;

  // A started reason survives closing; the ordinary cancellation is preselected again and a
  // receipt already read does not come back.
  function changeOpen(next: boolean): void {
    if (!next) {
      setMode("ordinary");
      setReceipt(null);
    }
    onOpenChange(next);
  }

  async function submit(): Promise<void> {
    const trimmedReason = mode === "extraordinary" ? reason.trim() : "";
    const result = await terminate.mutate({
      ...DECLARATIONS[mode],
      ...(trimmedReason.length > 0 && { reason: trimmedReason }),
    });
    if (!result.isSuccess) return;
    setReceipt(result.data);
    setReason("");
    onTerminated();
  }

  function formatInstant(iso: string): string {
    return toInstant(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  }

  function otherOption(other: Exclude<Mode, "ordinary">, label: string, hint: string): ReactNode {
    return (
      // The button's own overlay makes the whole row clickable.
      <div className="relative flex items-center justify-between gap-3 p-4 [&_button]:static [&_button]:whitespace-normal [&_button]:text-left [&_button]:after:absolute [&_button]:after:inset-0">
        <div className="flex flex-col items-start gap-1">
          <Button variant="link" onClick={() => setMode(other)} testId={`cancel-other-${other}`}>
            {label}
          </Button>
          <Text variant="muted">{hint}</Text>
        </div>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </div>
    );
  }

  const footer =
    receipt !== null ? (
      <Button onClick={() => changeOpen(false)} testId="cancel-contract-done">
        {t("billing-foundation.cancel.close")}
      </Button>
    ) : (
      <>
        <div className="w-full pb-1">
          <Text variant="muted">
            {reasonMissing
              ? t("billing-foundation.cancel.reasonMissing")
              : t("billing-foundation.cancel.onlyThisClick")}
          </Text>
        </div>
        <Button
          variant="secondary"
          disabled={terminate.pending}
          onClick={() => (mode === "ordinary" ? changeOpen(false) : setMode("ordinary"))}
          testId="cancel-contract-back"
        >
          {t("billing-foundation.cancel.back")}
        </Button>
        <Button
          variant="danger"
          disabled={reasonMissing || terminate.pending}
          loading={terminate.pending}
          onClick={submit}
          testId="cancel-contract-submit"
        >
          {t("billing-foundation.cancel.submit")}
        </Button>
      </>
    );

  if (!open) return null;

  return (
    <BillingSheet
      onOpenChange={changeOpen}
      title={t("billing-foundation.cancel.title")}
      testId="cancel-contract-dialog"
      footer={footer}
    >
      {receipt !== null ? (
        <div className="flex flex-col gap-1" data-testid="cancel-contract-receipt">
          <Text>
            {t("billing-foundation.cancel.receivedAt", {
              date: formatInstant(receipt.receivedAtIso),
            })}
          </Text>
          <Text>
            {receipt.effectiveAtIso !== null
              ? t("billing-foundation.cancel.effectiveAt", {
                  date: formatInstant(receipt.effectiveAtIso),
                })
              : t("billing-foundation.cancel.effectiveUnknown")}
          </Text>
          <Text>
            {t("billing-foundation.cancel.reference", {
              reference: contractTerminationReference(receipt.requestId),
            })}
          </Text>
          <Text variant="muted">{t("billing-foundation.cancel.emailConfirmation")}</Text>
        </div>
      ) : (
        <>
          {mode === "ordinary" && (
            <>
              <div className="flex flex-col gap-1">
                <Heading variant="group" testId="cancel-contract-summary">
                  {t("billing-foundation.cancel.endsOn", {
                    plan: planName,
                    date: toInstant(periodEndIso).toLocaleString(locale, { dateStyle: "long" }),
                  })}
                </Heading>
                {!pastDue && <Text>{t("billing-foundation.subscription.unchangedUntilEnd")}</Text>}
                {endedEffects === undefined && endedNoteKey !== undefined && (
                  <Text>{t(endedNoteKey)}</Text>
                )}
              </div>
              {endedEffects !== undefined && (
                <div className="flex flex-col gap-2">
                  <Heading variant="group">{t(endedEffects.titleKey)}</Heading>
                  <EndedEffectsList items={endedEffects.items} />
                </div>
              )}
              <div className="flex flex-col gap-2">
                <Heading variant="group">{t("billing-foundation.cancel.otherOptions")}</Heading>
                <div className="flex flex-col divide-y rounded-lg border">
                  {otherOption(
                    "extraordinary",
                    t("billing-foundation.cancel.kind.extraordinary"),
                    t("billing-foundation.cancel.extraordinaryHint"),
                  )}
                  {otherOption(
                    "withdrawal",
                    t("billing-foundation.cancel.declaration.withdrawal"),
                    t("billing-foundation.cancel.withdrawalHint"),
                  )}
                </div>
              </div>
            </>
          )}
          {mode === "extraordinary" && (
            <>
              <Heading variant="group">{t("billing-foundation.cancel.kind.extraordinary")}</Heading>
              <Text>{t("billing-foundation.cancel.extraordinaryHint")}</Text>
              <Field id="cancel-reason" label={t("billing-foundation.cancel.reason")} required>
                <Input
                  kind="textarea"
                  id="cancel-reason"
                  name="cancel-reason"
                  value={reason}
                  onChange={setReason}
                  required
                  rows={3}
                />
              </Field>
            </>
          )}
          {mode === "withdrawal" && (
            <>
              <Heading variant="group">
                {t("billing-foundation.cancel.declaration.withdrawal")}
              </Heading>
              <Text>{t("billing-foundation.cancel.withdrawalHint")}</Text>
            </>
          )}
          {terminate.error !== null && (
            <Banner variant="error" testId="cancel-contract-error">
              {t(terminate.error.i18nKey, terminate.error.i18nParams)}
            </Banner>
          )}
        </>
      )}
    </BillingSheet>
  );
}
