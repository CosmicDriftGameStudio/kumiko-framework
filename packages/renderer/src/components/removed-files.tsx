import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useClientActionRuntime } from "../app/client-actions.tsx";
import { dispatcherErrorText } from "../app/write-failed-error.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { fileDeletedPath } from "../file-urls.ts";
import { applyFormatSpec, type EditFieldViewModel } from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { isFileFieldType } from "./render-field-meta.ts";

/** What the surrounding record form tells the removed-files list of its file fields. */
export type RecordHost = {
  readonly dirty: boolean;
  readonly reload: (() => unknown) | undefined;
};

export const RecordHostContext = createContext<RecordHost>({ dirty: false, reload: undefined });

const MIN_REASON_LENGTH = 10;
const MAX_REASON_LENGTH = 500;

type RemovedFile = {
  readonly id: string;
  readonly fieldName: string | null;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly insertedAt: string;
  readonly insertedByName: string | null;
  readonly deletedAt: string;
  readonly deletedByName: string | null;
  /** Null while the record has to be kept. */
  readonly purgeAt: string | null;
  readonly canRestore: boolean;
  readonly restoreBlockedBy: "locked" | "field_full" | "not_in_a_plain_field" | null;
  readonly canPurge: boolean;
};

type RecordField = {
  readonly entityType: string;
  readonly entityId: string;
  readonly fieldName: string;
  readonly value: unknown;
  /** How many files the field takes; undefined for a list without a limit. */
  readonly capacity: number | undefined;
};

/** The files taken out of one file field of a saved record; renders nothing without any. */
export function RemovedFiles({ field }: { readonly field: EditFieldViewModel }): ReactNode {
  const dispatcher = useOptionalDispatcher();
  const holdsFiles = isFileFieldType(field.type) || field.type === "embedded";
  if (dispatcher === undefined || !holdsFiles) return null;
  const { entityType, entityId, fieldName, value } = field;
  if (entityType === undefined || entityId === undefined || fieldName === undefined) return null;
  const capacity = field.type === "files" || field.type === "images" ? field.maxCount : 1;
  return <RemovedFilesList {...{ entityType, entityId, fieldName, value, capacity }} />;
}

function useFileTexts() {
  const t = useTranslation();
  const locale = useLocale().locale();
  return {
    t,
    date: (instant: string): string => applyFormatSpec({ format: "date", locale }, instant, t),
    dateTime: (instant: string): string =>
      applyFormatSpec(
        { format: "timestamp", locale, dateStyle: "medium", timeStyle: "short" },
        instant,
        t,
      ),
    size: (bytes: number): string => {
      const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
      return bytes < 1_000_000
        ? `${number.format(Math.max(1, Math.round(bytes / 1000)))} KB`
        : `${number.format(bytes / 1_000_000)} MB`;
    },
  };
}

function RemovedFilesList({
  entityType,
  entityId,
  fieldName,
  value,
  capacity,
}: RecordField): ReactNode {
  const { Button, FillContainer, Grid, Text } = usePrimitives();
  const { t } = useFileTexts();
  const dispatcher = useOptionalDispatcher();
  const { notify } = useClientActionRuntime();
  const host = useContext(RecordHostContext);
  const query = useQuery<{
    readonly rows: readonly RemovedFile[];
    readonly recordTitle: string | null;
    readonly restoreDays: number;
  }>("files:query:deleted-files", {
    entityType,
    entityId,
  });
  const [open, setOpen] = useState(false);
  const [restoring, setRestoring] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [purging, setPurging] = useState<RemovedFile | undefined>(undefined);

  // A save that took a file out of the field changes the list; unsaved input does not.
  const valueKey = JSON.stringify(value ?? null);
  const savedValueRef = useRef(valueKey);
  const { refetch } = query;
  useEffect(() => {
    if (host.dirty || savedValueRef.current === valueKey) return;
    savedValueRef.current = valueKey;
    void refetch();
  }, [host.dirty, valueKey, refetch]);

  const rows = query.error
    ? []
    : (query.data?.rows ?? []).filter((row) => row.fieldName === fieldName);
  if (rows.length === 0) return null;

  const changed = (message: string): void => {
    notify?.({ tone: "success", text: message });
    void refetch();
    void host.reload?.();
  };
  const restore = async (file: RemovedFile): Promise<void> => {
    if (dispatcher === undefined) return;
    setRestoring(file.id);
    setFailure(undefined);
    const result = await dispatcher.write("files:write:restore-file", { fileRefId: file.id });
    setRestoring(undefined);
    if (!result.isSuccess) {
      setFailure(dispatcherErrorText(result.error, t));
      return;
    }
    changed(t("kumiko.removedFiles.restored", { name: file.fileName }));
  };

  return (
    <FillContainer className="w-full flex-col items-start gap-2" testId="removed-files">
      <Button variant="link" expanded={open} onClick={() => setOpen(!open)}>
        {open
          ? t("kumiko.removedFiles.hide")
          : rows.length === 1
            ? t("kumiko.removedFiles.showOne")
            : t("kumiko.removedFiles.showMany", { count: rows.length })}
      </Button>
      {open && (
        <>
          {/* A grid, not a FillContainer: its gap between two files also holds on native. */}
          <Grid columns={1}>
            {rows.map((file) => (
              <RemovedFileRow
                key={file.id}
                file={file}
                capacity={capacity}
                restoreDays={query.data?.restoreDays}
                dirty={host.dirty}
                restoring={restoring === file.id}
                onRestore={() => void restore(file)}
                onPurge={() => setPurging(file)}
              />
            ))}
          </Grid>
          {rows.every((file) => !file.canPurge) && (
            <Text variant="muted">{t("kumiko.removedFiles.purgeAdminOnly")}</Text>
          )}
          {failure !== undefined && <Text variant="error">{failure}</Text>}
        </>
      )}
      {purging !== undefined && (
        <PurgeDialog
          key={purging.id}
          file={purging}
          recordTitle={query.data?.recordTitle ?? null}
          onClose={() => setPurging(undefined)}
          onPurged={() => changed(t("kumiko.removedFiles.purged", { name: purging.fileName }))}
        />
      )}
    </FillContainer>
  );
}

/** Who added the file and who took it out, one line each. */
export function FileHistory({
  file,
}: {
  readonly file: Pick<
    RemovedFile,
    "insertedAt" | "insertedByName" | "size" | "deletedAt" | "deletedByName"
  >;
}): ReactNode {
  const { Text } = usePrimitives();
  const { t, date, dateTime, size } = useFileTexts();
  const uploaded = {
    date: date(file.insertedAt),
    name: file.insertedByName,
    size: size(file.size),
  };
  const removed = { date: dateTime(file.deletedAt), name: file.deletedByName };
  return (
    <>
      <Text variant="muted">
        {t(`kumiko.removedFiles.${uploaded.name === null ? "uploaded" : "uploadedBy"}`, uploaded)}
      </Text>
      <Text variant="muted">
        {t(`kumiko.removedFiles.${removed.name === null ? "removed" : "removedBy"}`, removed)}
      </Text>
    </>
  );
}

function RemovedFileRow({
  file,
  capacity,
  restoreDays,
  dirty,
  restoring,
  onRestore,
  onPurge,
}: {
  readonly file: RemovedFile;
  readonly capacity: number | undefined;
  readonly restoreDays: number | undefined;
  readonly dirty: boolean;
  readonly restoring: boolean;
  readonly onRestore: () => void;
  readonly onPurge: () => void;
}): ReactNode {
  const { Button, Card, FillContainer, Grid, Link, Text } = usePrimitives();
  const { t, date } = useFileTexts();
  const offersRestore = file.canRestore || file.restoreBlockedBy !== null;
  let restoreHint: string | undefined;
  if (file.restoreBlockedBy !== null) {
    const blocker =
      file.restoreBlockedBy === "field_full" && capacity === 1
        ? "field_taken"
        : file.restoreBlockedBy;
    // A held record has no expiry, so there is no number of days to promise for the current file.
    const timed =
      (blocker === "field_full" || blocker === "field_taken") &&
      file.purgeAt !== null &&
      restoreDays !== undefined &&
      restoreDays > 1;
    restoreHint = t(`kumiko.removedFiles.blocked.${blocker}${timed ? "_days" : ""}`, {
      max: capacity ?? 0,
      days: restoreDays ?? 0,
    });
  } else if (file.canRestore && dirty) {
    restoreHint = t("kumiko.removedFiles.saveFirst");
  }
  return (
    // Framed, so a removed file does not read like a current attachment.
    <Card options={{ radius: "lg" }}>
      <FillContainer
        className="w-full flex-col items-start gap-1"
        testId={`removed-file-${file.id}`}
      >
        <Text>{file.fileName}</Text>
        <FileHistory file={file} />
        <Text variant="muted">
          {file.purgeAt === null
            ? t("kumiko.removedFiles.kept")
            : t("kumiko.removedFiles.purgeAt", { date: date(file.purgeAt) })}
        </Text>
        <Grid columns="auto" tight>
          <Link
            href={fileDeletedPath(file.id)}
            target="_blank"
            opensFile={{ name: file.fileName, mimeType: file.mimeType }}
          >
            {t("kumiko.removedFiles.view")}
          </Link>
          {offersRestore && (
            <Button
              variant="secondary"
              size="sm"
              disabled={!file.canRestore || dirty}
              loading={restoring}
              onClick={onRestore}
            >
              {t("kumiko.actions.restore")}
            </Button>
          )}
          {file.canPurge && (
            <Button variant="danger-ghost" size="sm" onClick={onPurge}>
              {t("kumiko.removedFiles.purge")}
            </Button>
          )}
        </Grid>
        {restoreHint !== undefined && <Text variant="muted">{restoreHint}</Text>}
      </FillContainer>
    </Card>
  );
}

function PurgeDialog({
  file,
  recordTitle,
  onClose,
  onPurged,
}: {
  readonly file: RemovedFile;
  readonly recordTitle: string | null;
  readonly onClose: () => void;
  readonly onPurged: () => void;
}): ReactNode {
  const { Banner, Dialog, Field, Grid, Input, Text } = usePrimitives();
  const { t } = useFileTexts();
  const dispatcher = useOptionalDispatcher();
  const [reason, setReason] = useState("");
  let reasonIssue: string | undefined;
  if (reason.trim().length < MIN_REASON_LENGTH) {
    reasonIssue = t("kumiko.validation.too-short", { min: MIN_REASON_LENGTH });
  } else if (reason.length > MAX_REASON_LENGTH) {
    reasonIssue = t("kumiko.validation.too-long", { max: MAX_REASON_LENGTH });
  }
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // The dialog asks to close after every confirm; a refused purge has to stay open.
  const refusedRef = useRef(false);
  const purge = async (): Promise<void> => {
    if (dispatcher === undefined) return;
    setFailure(undefined);
    const result = await dispatcher.write("files:write:purge-file", {
      fileRefId: file.id,
      reason,
    });
    if (!result.isSuccess) {
      refusedRef.current = true;
      setFailure(dispatcherErrorText(result.error, t));
      return;
    }
    onPurged();
  };
  const fieldId = `purge-reason-${file.id}`;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (next) return;
        if (refusedRef.current) {
          refusedRef.current = false;
          return;
        }
        onClose();
      }}
      title={t("kumiko.removedFiles.dialogTitle")}
      description={t("kumiko.removedFiles.dialogText", { name: file.fileName })}
      confirmLabel={t("kumiko.removedFiles.purge")}
      confirmDisabled={reasonIssue !== undefined}
      variant="danger"
      initialFocus="cancel"
      onConfirm={purge}
      testId="purge-file-dialog"
    >
      <Grid columns={1}>
        <FileHistory file={file} />
        <Text>
          {recordTitle === null
            ? t("kumiko.removedFiles.dialogKeeps")
            : t("kumiko.removedFiles.dialogKeepsNamed", { record: recordTitle })}
        </Text>
        {failure !== undefined && (
          <Banner variant="error">{`${t("kumiko.removedFiles.notPurged")} ${failure}`}</Banner>
        )}
        {file.purgeAt === null && (
          <Banner variant="warning">{t("kumiko.removedFiles.retained")}</Banner>
        )}
        <Field id={fieldId} label={t("kumiko.removedFiles.reason")} required>
          <Input
            kind="textarea"
            id={fieldId}
            name={fieldId}
            value={reason}
            onChange={setReason}
            rows={3}
            required
          />
        </Field>
        <Text variant="muted">{t("kumiko.removedFiles.reasonHint")}</Text>
        {reason !== "" && reasonIssue !== undefined && <Text variant="small">{reasonIssue}</Text>}
      </Grid>
    </Dialog>
  );
}
