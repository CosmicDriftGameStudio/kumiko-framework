// Platform-neutral body of the export section (Art. 20): only renderer primitives, so the web
// and the native app share it and differ solely in how the signed download URL is opened.

import {
  useDispatcher,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import {
  type Dispatcher,
  type DispatcherError,
  EMPTY_VALUE_PLACEHOLDER,
  toInstant,
} from "@cosmicdrift/kumiko-renderer/headless";
import { type ReactNode, useEffect, useState } from "react";
import { failureStatus, type SectionStatus, StatusBanner } from "../../shared/web/index.ts";
import {
  EXPORT_JOB_STATUS,
  type ExportJobStatus,
  UserDataRightsHandlers,
  UserDataRightsQueries,
} from "./constants.ts";

// The export job runs asynchronously (worker-Lane-Cron, ~1 Min). While it is
// pending/running, the screen polls its status so the download appears without
// a manual reload.
const EXPORT_POLL_MS = 4000;

type ExportJob = {
  readonly id: string;
  readonly status: ExportJobStatus;
  readonly expiresAt?: string | null;
  readonly errorMessage?: string | null;
};
type ExportStatusResult =
  { readonly hasJob: false } | { readonly hasJob: true; readonly job: ExportJob };

// The day in the reader's own time zone; the UTC date of the raw instant can be one day early.
export function formatDate(iso: string | null | undefined, locale?: string): string {
  if (!iso) return EMPTY_VALUE_PLACEHOLDER;
  return toInstant(iso).toLocaleString(locale, { dateStyle: "long" });
}

/** Opens the signed download. Resolves to the failure to show, or null once it was started. */
export type StartDownload = (
  dispatcher: Dispatcher,
  type: string,
  payload: unknown,
) => Promise<DispatcherError | null>;

// Mounted by the renderer's ExtensionSectionMount (already wrapped in
// <Section title={...} testId="section-extension-...">) — takes no props of
// its own, ExtensionSectionProps (entityName/entityId/...) are unused since
// export status/actions are scoped to the current user session, not to a
// host entity row.
export type ExportSectionParts = {
  readonly intro: string;
  readonly request: ReactNode;
  readonly notices: ReactNode;
};

export function ExportSectionBody({
  startDownload,
  arrange,
}: {
  readonly startDownload: StartDownload;
  /** Places the parts itself; default is one under the other. */
  readonly arrange?: (parts: ExportSectionParts) => ReactNode;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button, Banner, Text } = usePrimitives();
  const dispatcher = useDispatcher();
  const statusQuery = useQuery<ExportStatusResult | null>(UserDataRightsQueries.exportStatus, {});
  const [status, setStatus] = useState<SectionStatus>({ kind: "idle" });

  const request = async (): Promise<void> => {
    setStatus({ kind: "submitting" });
    const res = await dispatcher.write(UserDataRightsHandlers.requestExport, {});
    if (!res.isSuccess) {
      setStatus(failureStatus(res.error, "userDataRights.privacyCenter.errors.generic"));
      return;
    }
    setStatus({ kind: "idle" });
    void statusQuery.refetch?.();
  };

  // Download runs through the dispatcher (which supplies X-CSRF-Token) instead of
  // an <a>-navigation: download-by-job returns a signed URL, which
  // postWithDownload navigates the browser to (content-disposition:
  // attachment → triggers a download).
  const downloadExport = async (jobId: string): Promise<void> => {
    const err = await startDownload(dispatcher, UserDataRightsQueries.downloadByJob, { jobId });
    if (err) setStatus(failureStatus(err, "userDataRights.privacyCenter.errors.generic"));
  };

  const result = statusQuery.data;
  const job = result?.hasJob ? result.job : null;
  const submitting = status.kind === "submitting";
  const inProgress =
    job?.status === EXPORT_JOB_STATUS.Pending || job?.status === EXPORT_JOB_STATUS.Running;
  const done = job?.status === EXPORT_JOB_STATUS.Done;
  const failed = job?.status === EXPORT_JOB_STATUS.Failed;

  // While the job is running: poll until Done/Failed, then auto-stop.
  const refetch = statusQuery.refetch;
  // biome-ignore lint/plugin: not yet converted to the framework hook set
  useEffect(() => {
    if (!inProgress || !refetch) return;
    const id = setInterval(() => void refetch(), EXPORT_POLL_MS);
    return () => clearInterval(id);
  }, [inProgress, refetch]);

  const intro = t("userDataRights.privacyCenter.export.intro");
  const requestButton = !inProgress && (
    <Button
      variant="secondary"
      onClick={() => void request()}
      disabled={submitting}
      loading={submitting}
      testId="privacy-export-request"
    >
      {done
        ? t("userDataRights.privacyCenter.export.requestNew")
        : submitting
          ? t("userDataRights.privacyCenter.export.requesting")
          : t("userDataRights.privacyCenter.export.request")}
    </Button>
  );
  const notices = (
    <>
      {statusQuery.error && (
        <Banner variant="error">{t("userDataRights.privacyCenter.errors.generic")}</Banner>
      )}
      {inProgress && (
        <Banner variant="info" testId="privacy-export-pending">
          {t("userDataRights.privacyCenter.export.pending")}
        </Banner>
      )}
      {failed && (
        <Banner variant="error" testId="privacy-export-failed">
          {t("userDataRights.privacyCenter.export.failed")}
        </Banner>
      )}
      {done && job && (
        <Banner variant="info" testId="privacy-export-ready">
          <Text>{t("userDataRights.privacyCenter.export.ready")}</Text>
          {job.expiresAt && (
            <Text variant="small">
              {t("userDataRights.privacyCenter.export.availableUntil", {
                date: formatDate(job.expiresAt, locale),
              })}
            </Text>
          )}
          <Button
            variant="secondary"
            onClick={() => void downloadExport(job.id)}
            testId="privacy-export-download"
          >
            {t("userDataRights.privacyCenter.export.download")}
          </Button>
        </Banner>
      )}
      <StatusBanner status={status} />
    </>
  );
  if (arrange !== undefined) return arrange({ intro, request: requestButton, notices });
  return (
    <>
      <Text variant="muted">{intro}</Text>
      {notices}
      {requestButton}
    </>
  );
}
