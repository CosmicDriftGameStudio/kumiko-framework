// File/image upload widget for the auto-edit form. Uploads via multipart POST
// to /api/files (mounted by the stack when a storageProvider is set), gets the
// FileRef UUID back and lifts it up as the field value. Image → uncropped
// rectangular preview (GET /api/files/:id, or the declared variant), file →
// file name link. A disabled input shows the value only, without controls.
// With onFilesPicked it only picks and hands the files over.

import { ImageIcon, Loader2, Upload } from "lucide-react";
import { type ChangeEvent, type DragEvent, type ReactNode, useRef, useState } from "react";
import { useSessionEndedSignal, useTrackFormUpload, useTranslation } from "../../index.ts";
import { useNarrowFileInput } from "../../inside-drawer.ts";
import { isSessionEndedCause } from "../../session/session-ended.tsx";
import { uploadErrorKey } from "../../upload-error-key.ts";
import { toAcceptAttr } from "../lib/accept-attr.ts";
import { cn } from "../lib/cn.ts";
import { resizeImageBeforeUpload } from "../lib/resize-image.ts";
import { uploadFileRef } from "../lib/upload-file-ref.ts";
import { Button as UiButton } from "../ui/button.tsx";
import { FileNameLink, FileThumbnail } from "./file-thumbnail.tsx";

export type FileUploadInputProps = {
  readonly kind: "file" | "image";
  readonly id: string;
  readonly value: string | null;
  readonly onChange: (fileId: string | null) => void;
  readonly accept?: readonly string[];
  readonly disabled?: boolean;
  readonly entityType?: string;
  readonly uploadActionForm?: string;
  readonly entityId?: string;
  readonly fieldName?: string;
  readonly subField?: string;
  readonly imageVariant?: string;
  readonly capture?: "environment" | "user";
  /** Pick-only when onFilesPicked is set: files go to the callback, nothing is uploaded; directory adds webkitdirectory. */
  readonly directory?: boolean;
  readonly multiple?: boolean;
  readonly onFilesPicked?: (files: readonly File[]) => void;
  readonly acceptDrop?: boolean;
  readonly pickLabel?: string;
  readonly testId?: string;
};

// React's input typings have no `webkitdirectory`; spreading keeps it typed-cast-free.
const DIRECTORY_INPUT_ATTRS = { webkitdirectory: "", multiple: true };

export function FileUploadInput({
  kind,
  id,
  value,
  onChange,
  accept,
  disabled,
  entityType,
  uploadActionForm,
  entityId,
  fieldName,
  subField,
  imageVariant,
  capture,
  directory,
  multiple,
  onFilesPicked,
  acceptDrop,
  pickLabel,
  testId,
}: FileUploadInputProps): ReactNode {
  const t = useTranslation();
  const sessionEnded = useSessionEndedSignal();
  const trackFormUpload = useTrackFormUpload();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const dropsFiles = acceptDrop === true && onFilesPicked !== undefined && disabled !== true;

  function onDrop(e: DragEvent<HTMLDivElement>): void {
    e.preventDefault();
    setDragOver(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) onFilesPicked?.(multiple === true ? dropped : dropped.slice(0, 1));
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    if (onFilesPicked !== undefined || directory === true) {
      onFilesPicked?.(Array.from(e.target.files ?? []));
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    const file = e.target.files?.[0];
    if (file === undefined) return;
    setUploading(true);
    setError(null);
    try {
      await trackFormUpload(async () => {
        const uploadFile = await resizeImageBeforeUpload(file);
        onChange(
          await uploadFileRef(uploadFile, {
            entityType,
            entityId,
            fieldName,
            subField,
            actionForm: uploadActionForm,
          }),
        );
      });
    } catch (cause) {
      if (isSessionEndedCause(cause)) sessionEnded?.notify();
      setError(t(uploadErrorKey(cause)));
    } finally {
      setUploading(false);
      // Clear the input so re-picking the SAME file still fires change — the
      // browser suppresses the event otherwise (no-op in jsdom, real-browser).
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const narrow = useNarrowFileInput();
  const acceptAttr = toAcceptAttr(accept);

  return (
    <div
      data-slot="file-upload"
      className={cn(
        "flex items-center",
        narrow ? "flex-wrap gap-2" : "gap-4",
        dropsFiles && "rounded-md border border-dashed p-3",
        dragOver && "bg-muted",
      )}
      {...(dropsFiles && {
        onDragOver: (e: DragEvent<HTMLDivElement>) => {
          e.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop,
      })}
    >
      {kind === "image" && value !== null && (
        <FileThumbnail
          fileId={value}
          {...(imageVariant !== undefined && { variant: imageVariant })}
        />
      )}
      {kind === "image" && value === null && (
        <div className="bg-muted text-muted-foreground flex h-24 w-32 items-center justify-center rounded-md border">
          <ImageIcon className="size-6" />
        </div>
      )}
      {kind === "file" && value !== null && (
        <FileNameLink
          fileId={value}
          fallbackLabel={t("kumiko.field.file-upload.attached")}
          className={cn("min-w-0 truncate", narrow && "basis-full")}
        />
      )}
      <input
        ref={inputRef}
        id={id}
        {...(testId !== undefined && { "data-testid": `${testId}-input` })}
        type="file"
        className="hidden"
        {...(acceptAttr !== undefined && { accept: acceptAttr })}
        {...(capture !== undefined && { capture })}
        {...(directory === true && DIRECTORY_INPUT_ATTRS)}
        {...(multiple === true && onFilesPicked !== undefined && { multiple: true })}
        onChange={(e) => void onPick(e)}
        disabled={disabled}
      />
      {disabled !== true && (
        <>
          <UiButton
            type="button"
            variant="outline"
            size="sm"
            data-slot="file-upload-pick"
            {...(narrow && { className: "h-9 flex-1" })}
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            {...(testId !== undefined && { "data-testid": `${testId}-pick` })}
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            {pickLabel ??
              (value !== null
                ? t("kumiko.field.file-upload.change")
                : t("kumiko.field.file-upload.upload"))}
          </UiButton>
          {value !== null && (
            <UiButton type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              {t("kumiko.field.file-upload.remove")}
            </UiButton>
          )}
        </>
      )}
      {error !== null && <span className="text-destructive text-xs">{error}</span>}
    </div>
  );
}
