import {
  useDispatcher,
  useLocale,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { PageSection, postWithDownload } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { failureStatus, type SectionStatus, StatusBanner } from "../../shared/web/index.ts";
import { STATUS_OPTION_KEY_PREFIX, USER_ME_QUERY, UserDataRightsHandlers } from "./constants.ts";
import { ExportSectionBody, formatDate } from "./export-section-body.tsx";

export { formatDate } from "./export-section-body.tsx";

// Export section (Art. 20), the one part of the declarative privacy-center screen that stays custom.
// Registered as an EditExtensionSection component (see client-plugin.tsx); the screen supplies the
// Section chrome. Download runs through the dispatcher (which supplies X-CSRF-Token), then the
// browser navigates to the signed URL.
export function ExportSection(): ReactNode {
  return <ExportSectionBody startDownload={postWithDownload} />;
}

const DANGER_OUTLINE =
  "border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive";

type Me = { readonly status?: string; readonly gracePeriodEnd?: string | null };

type PendingConfirm = "restrict" | "delete";

function PrivacyBox({
  title,
  text,
  action,
  children,
}: {
  readonly title: string;
  readonly text: string;
  readonly action: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const { Text } = usePrimitives();
  return (
    <section className="flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
        <div className="flex max-w-prose flex-col gap-1">
          <h2 className="font-semibold text-base">{title}</h2>
          <Text variant="muted">{text}</Text>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {children}
    </section>
  );
}

/** The privacy page as three boxes of the same build. Same commands as the declarative screen of the
 *  same id; an app opts in through `adaptSchema`. It always offers deletion, so an app that sets
 *  `privacyCenterShowDeletion: false` keeps the declarative screen. */
export function PrivacyCenterScreen(): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const { Banner, Button, Card, Dialog, PageHeader, Text } = usePrimitives();
  const headerSlot = usePageHeaderSlotAvailable();
  const me = useQuery<Me | null>(USER_ME_QUERY, {});
  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);
  const [restrictStatus, setRestrictStatus] = useState<SectionStatus>({ kind: "idle" });
  const [deletionStatus, setDeletionStatus] = useState<SectionStatus>({ kind: "idle" });

  const run = async (
    handler: string,
    setStatus: (status: SectionStatus) => void,
  ): Promise<void> => {
    setStatus({ kind: "submitting" });
    const result = await dispatcher.write(handler, {});
    if (!result.isSuccess) {
      setStatus(failureStatus(result.error, "userDataRights.privacyCenter.errors.generic"));
      return;
    }
    setStatus({ kind: "idle" });
    await me.refetch?.();
  };

  const accountStatus = me.data?.status;
  const restricted = accountStatus === "restricted";
  const deletionRequested = accountStatus === "deletionRequested";
  const title = t("screen:privacy-center.title");

  return (
    <PageSection maxWidth="4xl" className="mx-0" testId="privacy-center">
      <div className="flex flex-col gap-5">
        {PageHeader !== undefined && headerSlot ? (
          <PageHeader title={title} />
        ) : (
          <h1 className="font-semibold text-xl">{title}</h1>
        )}
        {me.error && (
          <Banner variant="error">{t("userDataRights.privacyCenter.errors.generic")}</Banner>
        )}
        <Card options={{ flat: true, padded: false, radius: "lg" }}>
          <div className="divide-y">
            <ExportSectionBody
              startDownload={postWithDownload}
              arrange={({ intro, request, notices }) => (
                <PrivacyBox
                  title={t("userDataRights.privacyCenter.export.title")}
                  text={intro}
                  action={request}
                >
                  {notices}
                </PrivacyBox>
              )}
            />
            <PrivacyBox
              title={t("userDataRights.privacyCenter.restriction.title")}
              text={t("userDataRights.privacyCenter.restriction.explainer")}
              action={
                restricted ? (
                  <Text>{t(`${STATUS_OPTION_KEY_PREFIX}restricted`)}</Text>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={accountStatus === undefined || restrictStatus.kind === "submitting"}
                    onClick={() => setConfirming("restrict")}
                    testId="privacy-restrict"
                  >
                    {t("userDataRights.privacyCenter.restriction.restrict")}
                  </Button>
                )
              }
            >
              <StatusBanner status={restrictStatus} />
            </PrivacyBox>
            <PrivacyBox
              title={t("userDataRights.privacyCenter.deletion.title")}
              text={t("userDataRights.privacyCenter.deletion.short")}
              action={
                deletionRequested ? (
                  <Button
                    variant="secondary"
                    loading={deletionStatus.kind === "submitting"}
                    disabled={deletionStatus.kind === "submitting"}
                    onClick={() => run(UserDataRightsHandlers.cancelDeletion, setDeletionStatus)}
                    testId="privacy-deletion-cancel"
                  >
                    {t("userDataRights.privacyCenter.deletion.cancel")}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    className={DANGER_OUTLINE}
                    disabled={accountStatus === undefined || deletionStatus.kind === "submitting"}
                    onClick={() => setConfirming("delete")}
                    testId="privacy-deletion-request"
                  >
                    {t("userDataRights.privacyCenter.deletion.delete")}
                  </Button>
                )
              }
            >
              {deletionRequested && (
                <Banner variant="info" testId="privacy-deletion-pending">
                  {`${t("userDataRights.privacyCenter.field.gracePeriodEnd")}: ${formatDate(me.data?.gracePeriodEnd, locale)}`}
                </Banner>
              )}
              <StatusBanner status={deletionStatus} />
            </PrivacyBox>
          </div>
        </Card>
      </div>
      <Dialog
        open={confirming === "restrict"}
        onOpenChange={(open) => setConfirming(open ? "restrict" : null)}
        title={t("userDataRights.privacyCenter.restriction.dialogTitle")}
        description={t("userDataRights.privacyCenter.restriction.dialogDescription")}
        confirmLabel={t("userDataRights.privacyCenter.restriction.restrict")}
        variant="danger"
        onConfirm={() => run(UserDataRightsHandlers.restrictAccount, setRestrictStatus)}
        testId="privacy-restrict-dialog"
      />
      <Dialog
        open={confirming === "delete"}
        onOpenChange={(open) => setConfirming(open ? "delete" : null)}
        title={t("userDataRights.privacyCenter.deletion.dialogTitle")}
        description={t("userDataRights.privacyCenter.deletion.dialogDescription")}
        confirmLabel={t("userDataRights.privacyCenter.deletion.delete")}
        variant="danger"
        onConfirm={() => run(UserDataRightsHandlers.requestDeletion, setDeletionStatus)}
        testId="privacy-deletion-dialog"
      />
    </PageSection>
  );
}
