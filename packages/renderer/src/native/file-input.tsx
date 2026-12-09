import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useTrackFormUpload } from "../components/form-pending-uploads.tsx";
import type { FileRefTarget } from "../file-upload.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import {
  FileCountLimitError,
  PickedFileRejectedError,
  TOO_LARGE_KEY,
  uploadErrorKey,
} from "../upload-error-key.ts";
import { assertPickedFileAllowed, spacedSize } from "../upload-limits.ts";
import { AudioRecorderSheet } from "./audio-recorder-sheet.tsx";
import { formatTypedDateTime } from "./date-time-value.ts";
import { FieldErrors } from "./field-errors.tsx";
import { AddRow, FileRow, ROW_TEXT_INSET } from "./file-rows.tsx";
import { type NativeFileServer, useNativeFileServer } from "./file-server.ts";
import { RuledRows } from "./layout-helpers.tsx";
import { ReportGap } from "./placeholders.tsx";
import { type DeviceFile, type SystemMenuAction, useSystemControls } from "./system-controls.ts";

type FileKindProps = Extract<InputProps, { kind: "file" | "image" }>;
type DropzoneProps = Extract<InputProps, { kind: "files-dropzone" }>;
type UploadTargetProps = Pick<
  FileKindProps,
  "entityType" | "entityId" | "fieldName" | "uploadActionForm"
>;
type Controls = ReturnType<typeof useSystemControls>;
type PickDocuments = NonNullable<Controls["pickDocuments"]>;
type PickImage = NonNullable<Controls["pickImage"]>;
type StartAudioRecording = NonNullable<Controls["startAudioRecording"]>;
type PhotoSource = "camera" | "library";

function targetOf(props: UploadTargetProps): FileRefTarget {
  return {
    entityType: props.entityType,
    entityId: props.entityId,
    fieldName: props.fieldName,
    actionForm: props.uploadActionForm,
  };
}

type Uploader = {
  readonly busy: boolean;
  readonly error: string | null;
  readonly upload: (job: () => Promise<void>) => Promise<void>;
};

function useUploader(
  limits: { readonly maxCount?: number | undefined; readonly maxSize?: string | undefined } = {},
): Uploader {
  const t = useTranslation();
  const trackFormUpload = useTrackFormUpload();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    upload: async (job) => {
      setBusy(true);
      setError(null);
      try {
        await trackFormUpload(job);
      } catch (cause) {
        const key = uploadErrorKey(cause);
        const text = t(key, { count: limits.maxCount });
        const reason =
          key === TOO_LARGE_KEY && limits.maxSize !== undefined
            ? `${text} (${t("kumiko.field.dropzone.limit-size", { size: spacedSize(limits.maxSize) })})`
            : text;
        setError(
          cause instanceof PickedFileRejectedError ? `${cause.fileName}: ${reason}` : reason,
        );
      } finally {
        setBusy(false);
      }
    },
  };
}

function FieldRows({
  rows,
  error,
  testId,
}: {
  readonly rows: readonly ReactNode[];
  readonly error: string | null;
  readonly testId: string;
}): ReactNode {
  return (
    <View>
      <RuledRows>{rows}</RuledRows>
      {error === null ? null : (
        <FieldErrors
          id={`${testId}-upload`}
          testId={`${testId}-upload`}
          texts={[error]}
          indent={ROW_TEXT_INSET}
        />
      )}
    </View>
  );
}

function FilePickRow({
  props,
  pickDocuments,
  fileServer,
}: {
  readonly props: FileKindProps;
  readonly pickDocuments: PickDocuments;
  readonly fileServer: NativeFileServer;
}): ReactNode {
  const t = useTranslation();
  const uploader = useUploader({ maxSize: props.maxSize });
  const [ownName, setOwnName] = useState<{ readonly id: string; readonly name: string }>();
  const { value } = props;
  const testId = props.testId ?? props.id;
  const pick = (): Promise<void> =>
    uploader.upload(async () => {
      const [file] = await pickDocuments({
        ...(props.accept !== undefined && { accept: props.accept }),
        multiple: false,
      });
      if (file === undefined) return;
      assertPickedFileAllowed(file, { accept: props.accept, maxSize: props.maxSize });
      const id = await fileServer.upload(file, targetOf(props));
      setOwnName({ id, name: file.name });
      props.onChange(id);
    });
  const rows =
    value === null
      ? [
          <AddRow
            key="add"
            testId={`${testId}-add`}
            label={props.pickLabel ?? t("kumiko.field.file-list.add")}
            busy={uploader.busy}
            onPress={pick}
          />,
        ]
      : [
          <FileRow
            key={value}
            fileId={value}
            knownName={ownName?.id === value ? ownName.name : undefined}
            testId={`${testId}-file`}
            onRemove={() => props.onChange(null)}
          />,
        ];
  return <FieldRows rows={rows} error={uploader.error} testId={testId} />;
}

// The recording is always m4a (audio/mp4), so recording is offered only where that is accepted.
const RECORDING_ACCEPT_ENTRIES: readonly string[] = ["m4a", ".m4a", "audio/mp4", "audio/*"];

function acceptsAudio(accept: readonly string[] | undefined): boolean {
  return accept?.some((entry) => RECORDING_ACCEPT_ENTRIES.includes(entry.toLowerCase())) === true;
}

// Date and time in the locale's order; ":" and "/" are not safe in file names.
function recordingFileName(prefix: string, locale: string): string {
  const stamp = formatTypedDateTime(Temporal.Now.plainDateTimeISO(), locale, true)
    .replaceAll(":", ".")
    .replaceAll("/", "-");
  return `${prefix} ${stamp}.m4a`;
}

type AudioSource = "record" | "file";

function AudioPickRow({
  props,
  pickDocuments,
  startAudioRecording,
  fileServer,
}: {
  readonly props: FileKindProps;
  readonly pickDocuments: PickDocuments;
  readonly startAudioRecording: StartAudioRecording;
  readonly fileServer: NativeFileServer;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Menu } = useSystemControls();
  const uploader = useUploader({ maxSize: props.maxSize });
  const [ownName, setOwnName] = useState<{ readonly id: string; readonly name: string }>();
  const [recorderOpen, setRecorderOpen] = useState(false);
  const { value } = props;
  const testId = props.testId ?? props.id;
  const sources: readonly AudioSource[] = ["record", "file"];
  const labelOf = (source: AudioSource): string =>
    t(
      source === "record"
        ? "kumiko.field.file-upload.record-audio"
        : "kumiko.field.file-upload.choose-file",
    );
  const store = async (file: DeviceFile): Promise<void> => {
    assertPickedFileAllowed(file, { accept: props.accept, maxSize: props.maxSize });
    const id = await fileServer.upload(file, targetOf(props));
    setOwnName({ id, name: file.name });
    props.onChange(id);
  };
  const pickFile = (): Promise<void> =>
    uploader.upload(async () => {
      const [file] = await pickDocuments({
        ...(props.accept !== undefined && { accept: props.accept }),
        multiple: false,
      });
      if (file !== undefined) await store(file);
    });
  const pick = (source: AudioSource): void => {
    if (source === "record") setRecorderOpen(true);
    else void pickFile();
  };
  const actions: readonly SystemMenuAction[] = sources.map((source) => ({
    id: source,
    title: labelOf(source),
  }));
  let rows: ReactNode[];
  if (value !== null) {
    rows = [
      <FileRow
        key={value}
        fileId={value}
        knownName={ownName?.id === value ? ownName.name : undefined}
        testId={`${testId}-file`}
        onRemove={() => props.onChange(null)}
      />,
    ];
  } else if (Menu === undefined) {
    rows = sources.map((source) => (
      <AddRow
        key={source}
        testId={`${testId}-${source}`}
        label={labelOf(source)}
        busy={uploader.busy}
        onPress={() => pick(source)}
      />
    ));
  } else if (uploader.busy) {
    rows = [
      <AddRow
        key="add"
        testId={`${testId}-add`}
        label={props.pickLabel ?? t("kumiko.field.file-list.add")}
        busy
      />,
    ];
  } else {
    rows = [
      <Menu
        key="menu"
        fill
        actions={actions}
        onPick={(id) => {
          const source = sources.find((candidate) => candidate === id);
          if (source !== undefined) pick(source);
        }}
      >
        <AddRow
          testId={`${testId}-add`}
          label={props.pickLabel ?? t("kumiko.field.file-list.add")}
          busy={uploader.busy}
        />
      </Menu>,
    ];
  }
  return (
    <>
      <FieldRows rows={rows} error={uploader.error} testId={testId} />
      <AudioRecorderSheet
        visible={recorderOpen}
        startRecording={startAudioRecording}
        onClose={() => setRecorderOpen(false)}
        onDone={(recording) => {
          setRecorderOpen(false);
          void uploader.upload(async () => {
            const recorded = await recording.stop();
            await store({
              ...recorded,
              name: recordingFileName(t("kumiko.field.audio-recorder.file-name"), locale),
            });
          });
        }}
      />
    </>
  );
}

function FileKindInput(props: FileKindProps): ReactNode {
  const { pickDocuments, startAudioRecording } = useSystemControls();
  const fileServer = useNativeFileServer();
  if (props.disabled === true || pickDocuments === undefined || fileServer === undefined) {
    return props.value === null ? null : (
      <FieldRows
        rows={[
          <FileRow
            key={props.value}
            fileId={props.value}
            testId={`${props.testId ?? props.id}-file`}
          />,
        ]}
        error={null}
        testId={props.testId ?? props.id}
      />
    );
  }
  if (startAudioRecording !== undefined && acceptsAudio(props.accept)) {
    return (
      <AudioPickRow
        props={props}
        pickDocuments={pickDocuments}
        startAudioRecording={startAudioRecording}
        fileServer={fileServer}
      />
    );
  }
  return <FilePickRow props={props} pickDocuments={pickDocuments} fileServer={fileServer} />;
}

function ImagePickRow({
  props,
  pickImage,
  fileServer,
}: {
  readonly props: FileKindProps;
  readonly pickImage: PickImage;
  readonly fileServer: NativeFileServer;
}): ReactNode {
  const t = useTranslation();
  const { Menu } = useSystemControls();
  const uploader = useUploader({ maxSize: props.maxSize });
  const [ownName, setOwnName] = useState<{ readonly id: string; readonly name: string }>();
  const { value } = props;
  const testId = props.testId ?? props.id;
  const sources: readonly PhotoSource[] =
    props.capture === undefined ? ["library", "camera"] : ["camera", "library"];
  const labelOf = (source: PhotoSource): string =>
    t(
      source === "camera"
        ? "kumiko.field.file-upload.take-photo"
        : "kumiko.field.file-upload.choose-photo",
    );
  const pick = (source: PhotoSource): Promise<void> =>
    uploader.upload(async () => {
      const file = await pickImage({ source });
      if (file === undefined) return;
      assertPickedFileAllowed(file, { accept: props.accept, maxSize: props.maxSize });
      const id = await fileServer.upload(file, targetOf(props));
      setOwnName({ id, name: file.name });
      props.onChange(id);
    });
  const actions: readonly SystemMenuAction[] = sources.map((source) => ({
    id: source,
    title: labelOf(source),
  }));
  const addLabel = props.pickLabel ?? t("kumiko.field.file-upload.add-photo");
  let rows: ReactNode[];
  if (value !== null) {
    rows = [
      <FileRow
        key={value}
        fileId={value}
        knownName={ownName?.id === value ? ownName.name : undefined}
        testId={`${testId}-file`}
        isImage
        imageVariant={props.imageVariant}
        onRemove={() => props.onChange(null)}
      />,
    ];
  } else if (Menu === undefined) {
    rows = sources.map((source) => (
      <AddRow
        key={source}
        testId={`${testId}-${source}`}
        label={labelOf(source)}
        busy={uploader.busy}
        onPress={() => pick(source)}
      />
    ));
  } else if (uploader.busy) {
    rows = [<AddRow key="add" testId={`${testId}-add`} label={addLabel} busy />];
  } else {
    rows = [
      <Menu
        key="menu"
        fill
        actions={actions}
        onPick={(id) => {
          const source = sources.find((candidate) => candidate === id);
          if (source !== undefined) void pick(source);
        }}
      >
        <AddRow testId={`${testId}-add`} label={addLabel} busy={uploader.busy} />
      </Menu>,
    ];
  }
  return <FieldRows rows={rows} error={uploader.error} testId={testId} />;
}

function ImageKindInput(props: FileKindProps): ReactNode {
  const { pickImage } = useSystemControls();
  const fileServer = useNativeFileServer();
  if (props.disabled === true || pickImage === undefined || fileServer === undefined) {
    return props.value === null ? null : (
      <FieldRows
        rows={[
          <FileRow
            key={props.value}
            fileId={props.value}
            testId={`${props.testId ?? props.id}-file`}
            isImage
            imageVariant={props.imageVariant}
          />,
        ]}
        error={null}
        testId={props.testId ?? props.id}
      />
    );
  }
  return <ImagePickRow props={props} pickImage={pickImage} fileServer={fileServer} />;
}

function DropzonePickRow({
  props,
  pickDocuments,
  fileServer,
}: {
  readonly props: DropzoneProps;
  readonly pickDocuments: PickDocuments;
  readonly fileServer: NativeFileServer;
}): ReactNode {
  const t = useTranslation();
  const uploader = useUploader({ maxCount: props.maxCount, maxSize: props.maxSize });
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const { maxCount } = props;
  const testId = props.testId ?? props.id;
  const add = (): Promise<void> =>
    uploader.upload(async () => {
      const files: readonly DeviceFile[] = await pickDocuments({
        ...(props.accept !== undefined && { accept: props.accept }),
        multiple: true,
      });
      let ids = props.value;
      for (const file of files) {
        if (maxCount !== undefined && ids.length >= maxCount) throw new FileCountLimitError();
        assertPickedFileAllowed(file, { accept: props.accept, maxSize: props.maxSize });
        const id = await fileServer.upload(file, targetOf(props));
        ids = [...ids, id];
        setNames((current) => new Map(current).set(id, file.name));
        props.onChange(ids);
      }
    });
  const rows: ReactNode[] = props.value.map((fileId) => (
    <FileRow
      key={fileId}
      fileId={fileId}
      knownName={names.get(fileId)}
      testId={`${testId}-file-${fileId}`}
      onRemove={() => props.onChange(props.value.filter((id) => id !== fileId))}
    />
  ));
  if (maxCount === undefined || props.value.length < maxCount) {
    rows.push(
      <AddRow
        key="add"
        testId={`${testId}-add`}
        label={t("kumiko.field.file-list.add")}
        busy={uploader.busy}
        onPress={add}
      />,
    );
  }
  return <FieldRows rows={rows} error={uploader.error} testId={testId} />;
}

function FilesDropzoneKindInput(props: DropzoneProps): ReactNode {
  const { pickDocuments } = useSystemControls();
  const fileServer = useNativeFileServer();
  const testId = props.testId ?? props.id;
  if (props.disabled === true || pickDocuments === undefined || fileServer === undefined) {
    return props.value.length === 0 ? null : (
      <FieldRows
        rows={props.value.map((fileId) => (
          <FileRow key={fileId} fileId={fileId} testId={`${testId}-file-${fileId}`} />
        ))}
        error={null}
        testId={testId}
      />
    );
  }
  return <DropzonePickRow props={props} pickDocuments={pickDocuments} fileServer={fileServer} />;
}

export function NativeFileKindInput(props: FileKindProps | DropzoneProps): ReactNode {
  if (props.kind === "files-dropzone") return <FilesDropzoneKindInput {...props} />;
  if (props.onFilesPicked !== undefined || props.directory === true) {
    return <ReportGap name={`Input ${props.kind} onFilesPicked`} />;
  }
  return props.kind === "image" ? <ImageKindInput {...props} /> : <FileKindInput {...props} />;
}
