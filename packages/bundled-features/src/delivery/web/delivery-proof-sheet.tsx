// The delivery proof as a sheet of paper: sender on top, the result as the headline, every fact once.
// An app opts in through `adaptSchema`; without it the declarative detail screen stays.

import {
  useNav,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import {
  ErrorState,
  LoadingState,
  PageSection,
  PaperSheet,
} from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { NoteText } from "./delivery-proof-note-cell.tsx";
import { PROOF_DETAIL_QUERY, type ProofNote } from "./proof-names.ts";
import { DeliveryScreens } from "./public-names.ts";

type ProofDetail = {
  readonly tenantName: string;
  readonly heading: string;
  readonly typeLabel: string;
  readonly recipientLabel: string;
  readonly address: string | null;
  readonly addressHash: string | null;
  readonly canViewAddress: boolean;
  readonly whenText: string;
  readonly asOfText: string;
  readonly onBehalfNote: ProofNote | null;
  readonly subjectNote: ProofNote | null;
  readonly nextStepNote: ProofNote | null;
  readonly stepSent: ProofNote;
  readonly stepAccepted: ProofNote;
  readonly stepBounced: ProofNote;
  readonly notReadNote: ProofNote;
  readonly keepNote: ProofNote;
  readonly wasSent: boolean;
  readonly cameBack: boolean;
  readonly hasContent: boolean;
  readonly text: string;
};

function resultKey(proof: ProofDetail): string {
  if (proof.cameBack) return "delivery.proof.result.bounced";
  if (proof.wasSent) return "delivery.proof.result.sent";
  return proof.stepSent.key === "delivery.proof.sent.waiting"
    ? "delivery.proof.result.waiting"
    : "delivery.proof.result.notSent";
}

function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Sheet({ proof }: { readonly proof: ProofDetail }): ReactNode {
  const t = useTranslation();
  const { address } = proof;
  const hasOwnAddress = address !== null && address !== "" && address !== proof.recipientLabel;
  return (
    <PaperSheet>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b pb-4">
        <p className="font-semibold text-base">{proof.tenantName}</p>
        <p className="text-muted-foreground">
          {t("delivery.proof.field.asOf")}: {proof.asOfText}
        </p>
      </header>
      <div className="flex flex-col gap-2">
        <p className="text-muted-foreground">{t("delivery.proof.section.send")}</p>
        <h2 className="font-semibold text-2xl">{t(resultKey(proof))}</h2>
        {proof.nextStepNote !== null && (
          <p>
            <NoteText note={proof.nextStepNote} />
          </p>
        )}
      </div>
      <dl className="divide-y border-y">
        <Fact label={t("delivery.log.col.recipient")}>{proof.recipientLabel}</Fact>
        {hasOwnAddress && <Fact label={t("delivery.proof.field.address")}>{address}</Fact>}
        <Fact label={t("delivery.proof.field.when")}>{proof.whenText}</Fact>
        <Fact label={t("delivery.proof.field.kind")}>{proof.typeLabel}</Fact>
        {proof.onBehalfNote !== null && (
          <Fact label={t("delivery.proof.field.onBehalf")}>
            <NoteText note={proof.onBehalfNote} />
          </Fact>
        )}
        {proof.subjectNote !== null && (
          <Fact label={t("delivery.proof.field.subject")}>
            <NoteText note={proof.subjectNote} />
          </Fact>
        )}
        {proof.wasSent ? (
          <Fact label={t("delivery.proof.field.stepAccepted")}>
            <NoteText note={proof.stepAccepted} />
          </Fact>
        ) : (
          <Fact label={t("delivery.proof.field.stepSent")}>
            <NoteText note={proof.stepSent} />
          </Fact>
        )}
        {proof.cameBack && (
          <Fact label={t("delivery.proof.field.stepBounced")}>
            <NoteText note={proof.stepBounced} />
          </Fact>
        )}
      </dl>
      {proof.hasContent && (
        <section className="flex flex-col gap-2">
          <h3 className="text-muted-foreground">{t("delivery.proof.field.text")}</h3>
          <div className="flex flex-col gap-3 rounded-md border p-4">
            {proof.heading !== proof.typeLabel && <p className="font-semibold">{proof.heading}</p>}
            <p className="whitespace-pre-wrap break-words">{proof.text}</p>
          </div>
        </section>
      )}
      <footer className="flex flex-col gap-1 text-muted-foreground text-xs">
        {proof.wasSent && (
          <p>
            <NoteText note={proof.notReadNote} />
          </p>
        )}
        <p>
          <NoteText note={proof.keepNote} />
        </p>
      </footer>
    </PaperSheet>
  );
}

export function DeliveryProofScreen(): ReactNode {
  const t = useTranslation();
  const nav = useNav();
  const { Button, PageHeader } = usePrimitives();
  const headerSlot = usePageHeaderSlotAvailable();
  const id = nav.route?.entityId ?? "";
  const query = useQuery<ProofDetail>(PROOF_DETAIL_QUERY, { id }, { enabled: id !== "" });
  if (query.error !== null) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (query.data === null) return <LoadingState />;
  const proof = query.data;
  const { addressHash } = proof;
  return (
    <PageSection>
      <div className="flex flex-col gap-4">
        {PageHeader !== undefined && headerSlot && (
          <PageHeader title={t("delivery.proof.section.send")} />
        )}
        <div className="flex flex-wrap justify-between gap-3 print:hidden">
          <Button
            variant="secondary"
            onClick={() => nav.navigate({ screenId: DeliveryScreens.log })}
          >
            {t("delivery.proof.back")}
          </Button>
          <div className="flex flex-wrap gap-3">
            {proof.canViewAddress && addressHash !== null && (
              <Button
                variant="secondary"
                onClick={() =>
                  nav.navigate({ screenId: DeliveryScreens.addressHistory, entityId: addressHash })
                }
              >
                {t("delivery.proof.viewAddress")}
              </Button>
            )}
            <Button onClick={() => globalThis.print()}>{t("delivery.proof.print")}</Button>
          </div>
        </div>
        <div className="rounded-lg bg-muted p-4 sm:p-8 print:bg-transparent print:p-0">
          <Sheet proof={proof} />
        </div>
      </div>
    </PageSection>
  );
}
