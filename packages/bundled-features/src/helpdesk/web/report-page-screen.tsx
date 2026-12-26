// "Report a problem" with the caller's own reports beside it. Same command, uploads and queries as
// the declarative screens `report` and `my-requests`; an app opts in through `adaptSchema`, which must
// leave `report` alone: its schema tells whether the app asks for a phone number.

import {
  dispatcherErrorText,
  useAppFeatures,
  useDispatcher,
  useLocale,
  useNav,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useQuery,
  useSubmit,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { toInstant } from "@cosmicdrift/kumiko-renderer/headless";
import {
  FileUploadFailedError,
  KumikoLink,
  PageSection,
  RadioStrip,
  StatusBadge,
  type StatusBadgeTone,
  UploadZone,
  uploadFileRef,
  useToast,
} from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useRef, useState } from "react";
import {
  HELPDESK_ADMIN_KINDS,
  HELPDESK_FEATURE,
  HELPDESK_KIND,
  HELPDESK_MAX_FILES,
  HELPDESK_STATUS,
  HELPDESK_UPLOAD_FIELD,
  HelpdeskHandlers,
  HelpdeskQueries,
  HelpdeskScreens,
  type HelpdeskStatus,
} from "./constants.ts";

type ReportKind = (typeof HELPDESK_ADMIN_KINDS)[number];

const MESSAGE_LABEL: Record<ReportKind, string> = {
  [HELPDESK_KIND.Bug]: "helpdesk:report.field.message",
  [HELPDESK_KIND.Question]: "helpdesk:report.field.message.question",
  [HELPDESK_KIND.Wish]: "helpdesk:report.field.message.wish",
};

const STATUS_TONE: Record<HelpdeskStatus, StatusBadgeTone> = {
  [HELPDESK_STATUS.Open]: "warn",
  [HELPDESK_STATUS.Answered]: "ok",
  [HELPDESK_STATUS.Done]: "muted",
};

const MY_REQUEST_SCREEN_ID = "my-request";
const MY_REQUESTS_SCREEN_ID = "my-requests";
const VISIBLE_REPORTS = 8;
const MAX_FILE_SIZE_LABEL = "10 MB";

type MyRequests = {
  readonly rows: readonly {
    readonly id: string;
    readonly subject: string;
    readonly status: HelpdeskStatus;
    readonly createdAt: string;
    readonly replyMessage: string | null;
  }[];
  readonly nextCursor: string | null;
};

class TooManyFilesError extends Error {}

function uploadErrorText(cause: unknown, t: ReturnType<typeof useTranslation>): string {
  if (cause instanceof TooManyFilesError) {
    return t("kumiko.widget.upload.max-count", { count: HELPDESK_MAX_FILES });
  }
  if (cause instanceof FileUploadFailedError) {
    if (cause.i18nKey !== undefined) return t(cause.i18nKey);
    if (cause.httpStatus === 413) return t("kumiko.widget.upload.too-large");
    if (cause.httpStatus === 415) return t("kumiko.widget.upload.invalid-type");
  }
  return t("kumiko.widget.upload.error");
}

type PhoneMode = "off" | "optional" | "required";

function usePhoneMode(): PhoneMode {
  const report = useAppFeatures()
    .find((feature) => feature.featureName === HELPDESK_FEATURE)
    ?.screens.find((screen) => screen.id === "report");
  if (report?.type !== "actionForm") return "off";
  const { phone } = report.fields;
  if (phone === undefined) return "off";
  return "required" in phone && phone.required === true ? "required" : "optional";
}

function ReportFiles({
  fileIds,
  onChange,
  onPendingChange,
  disabled,
}: {
  readonly fileIds: readonly string[];
  readonly onChange: (fileIds: readonly string[]) => void;
  readonly onPendingChange: (pending: number) => void;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  // Uploads of one batch finish independently, so the counts live outside the render.
  const ids = useRef(fileIds);
  const uploading = useRef(0);
  const pending = useRef(0);

  const setIds = (next: readonly string[]) => {
    ids.current = next;
    onChange(next);
  };

  const upload = async (file: File): Promise<string> => {
    if (ids.current.length + uploading.current >= HELPDESK_MAX_FILES) {
      throw new TooManyFilesError();
    }
    uploading.current += 1;
    try {
      const fileId = await uploadFileRef(file, {
        actionForm: HelpdeskScreens.report,
        fieldName: HELPDESK_UPLOAD_FIELD,
      });
      setIds([...ids.current, fileId]);
      return fileId;
    } finally {
      uploading.current -= 1;
    }
  };

  return (
    // One line instead of the tall drop area, so it stays smaller than the text field.
    <div className="[&_label>svg]:size-5 [&_label]:flex-row [&_label]:flex-wrap [&_label]:justify-center [&_label]:gap-x-3 [&_label]:gap-y-1 [&_label]:border [&_label]:p-4">
      <UploadZone
        testId="report-files"
        title={t("kumiko.field.dropzone.title")}
        hint={[
          t("kumiko.field.dropzone.limit-size", { size: MAX_FILE_SIZE_LABEL }),
          t("kumiko.field.dropzone.limit-count", { count: HELPDESK_MAX_FILES }),
        ].join(" · ")}
        disabled={disabled}
        doneValues={fileIds}
        trackUpload={async (work) => {
          pending.current += 1;
          onPendingChange(pending.current);
          try {
            return await work();
          } finally {
            pending.current -= 1;
            onPendingChange(pending.current);
          }
        }}
        onUpload={upload}
        onRemove={(fileId) => setIds(ids.current.filter((id) => id !== fileId))}
        describeError={(cause) => uploadErrorText(cause, t)}
      />
    </div>
  );
}

function ReportForm(): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const nav = useNav();
  const { toast } = useToast();
  const { Banner, Button, Card, Field, Form, Input, Text } = usePrimitives();
  const phoneMode = usePhoneMode();
  const [pendingUploads, setPendingUploads] = useState(0);
  const [kind, setKind] = useState<ReportKind>(HELPDESK_KIND.Bug);
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [fileIds, setFileIds] = useState<readonly string[]>([]);
  // A ref, because the leave guard asks before React renders again.
  const sent = useRef(false);
  const { submitting, error, submit } = useSubmit<string>(t("kumiko.errors.internal"));
  useUnsavedInputSource(() => !sent.current && (message.trim() !== "" || fileIds.length > 0));

  const page = nav.searchParams["page"] ?? "";
  const canSend =
    !submitting &&
    pendingUploads === 0 &&
    message.trim() !== "" &&
    (phoneMode !== "required" || phone.trim() !== "");

  const send = () =>
    submit(async () => {
      const result = await dispatcher.write<{ readonly id: string }>(HelpdeskHandlers.report, {
        kind,
        message,
        ...(phone.trim() !== "" && { phone }),
        ...(page !== "" && { page }),
        ...(fileIds.length > 0 && { [HELPDESK_UPLOAD_FIELD]: fileIds }),
      });
      if (!result.isSuccess) return dispatcherErrorText(result.error, t);
      sent.current = true;
      toast({ title: t("helpdesk:report.success"), variant: "ok" });
      nav.navigate({ screenId: MY_REQUEST_SCREEN_ID, entityId: result.data.id });
      return null;
    });

  return (
    <Card options={{ flat: true, padded: false, radius: "lg" }}>
      <Form
        chromeless
        testId="report-form"
        onSubmit={(event) => {
          event?.preventDefault();
          if (canSend) void send();
        }}
      >
        <div className="flex flex-col gap-5 p-5">
          {error !== null && (
            <Banner variant="error" testId="report-error">
              {error}
            </Banner>
          )}
          <RadioStrip
            legend={t("helpdesk:report.field.kind")}
            name="kind"
            options={HELPDESK_ADMIN_KINDS.map((option) => ({
              value: option,
              label: t(`helpdesk:entity:helpdesk-request:field:kind:option:${option}`),
            }))}
            value={kind}
            onChange={setKind}
          />
          <Field
            id="report-message"
            label={t(MESSAGE_LABEL[kind])}
            description={t("helpdesk:report.field.message.description")}
            required
          >
            <Input
              kind="textarea"
              id="report-message"
              name="message"
              rows={8}
              value={message}
              onChange={setMessage}
              disabled={submitting}
              required
            />
          </Field>
          {phoneMode !== "off" && (
            <Field
              id="report-phone"
              label={t("helpdesk:report.field.phone")}
              required={phoneMode === "required"}
            >
              <Input
                kind="text"
                id="report-phone"
                name="phone"
                value={phone}
                onChange={setPhone}
                disabled={submitting}
              />
            </Field>
          )}
          <ReportFiles
            fileIds={fileIds}
            onChange={setFileIds}
            onPendingChange={setPendingUploads}
            disabled={submitting}
          />
          {page !== "" && (
            <Text variant="muted">{`${t("helpdesk:report.field.page")}: ${page}`}</Text>
          )}
        </div>
        <div className="flex flex-col gap-3 border-t p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <Text variant="muted">{t("helpdesk:report.field.files.description")}</Text>
          <div className="shrink-0">
            <Button type="submit" loading={submitting} disabled={!canSend} testId="report-submit">
              {t("helpdesk:report.submit")}
            </Button>
          </div>
        </div>
      </Form>
    </Card>
  );
}

function MyReports(): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Banner, Card, Text } = usePrimitives();
  const requests = useQuery<MyRequests>(HelpdeskQueries.myRequests, { limit: VISIBLE_REPORTS });
  const rows = requests.data?.rows ?? [];
  return (
    <section className="self-start">
      <Card options={{ flat: true, padded: false, radius: "lg" }}>
        <div className="divide-y">
          <h2 className="px-5 py-4 font-semibold text-base">{t("screen:my-requests.title")}</h2>
          {requests.error && (
            <div className="p-5">
              <Banner variant="error">{dispatcherErrorText(requests.error, t)}</Banner>
            </div>
          )}
          {requests.data && rows.length === 0 && (
            <div className="p-5">
              <Text variant="muted">{t("helpdesk:my-requests.empty")}</Text>
            </div>
          )}
          {rows.map((row) => (
            <KumikoLink
              key={row.id}
              to={{ screenId: MY_REQUEST_SCREEN_ID, entityId: row.id }}
              className="flex flex-col gap-1.5 px-5 py-3 hover:bg-muted"
            >
              <span className="line-clamp-2 font-medium text-sm">{row.subject}</span>
              {row.replyMessage !== null && (
                <span className="line-clamp-2 text-sm">
                  {`${t("helpdesk:my-requests.answer")}: ${row.replyMessage}`}
                </span>
              )}
              <span className="flex items-center justify-between gap-3 text-muted-foreground text-sm">
                {toInstant(row.createdAt).toLocaleString(locale, { dateStyle: "medium" })}
                <StatusBadge tone={STATUS_TONE[row.status]}>
                  {t(`helpdesk:entity:helpdesk-request:field:status:option:${row.status}`)}
                </StatusBadge>
              </span>
            </KumikoLink>
          ))}
          {requests.data?.nextCursor != null && (
            <KumikoLink
              to={{ screenId: MY_REQUESTS_SCREEN_ID }}
              className="block px-5 py-3 font-medium text-sm hover:bg-muted"
            >
              {t("helpdesk:my-requests.all")}
            </KumikoLink>
          )}
        </div>
      </Card>
    </section>
  );
}

export function ReportPageScreen(): ReactNode {
  const t = useTranslation();
  const { PageHeader } = usePrimitives();
  const headerSlot = usePageHeaderSlotAvailable();
  const title = t("screen:report-page.title");
  return (
    <PageSection testId="report-page">
      <div className="flex flex-col gap-5">
        {PageHeader !== undefined && headerSlot ? (
          <PageHeader title={title} />
        ) : (
          <h1 className="font-semibold text-xl">{title}</h1>
        )}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <ReportForm />
          <MyReports />
        </div>
      </div>
    </PageSection>
  );
}
