import { FileUploadFailedError } from "./file-upload.ts";

/** A dropzone refused a file because the field already holds `maxCount` files. */
export class FileCountLimitError extends Error {}

/** A picked file was refused before any upload; the name tells the user which one. */
export class PickedFileRejectedError extends Error {
  constructor(readonly fileName: string) {
    super(fileName);
  }
}

/** A picked file is bigger than the field's `maxSize`. */
export class FileTooLargeError extends PickedFileRejectedError {}

/** A picked file does not match the field's `accept`. */
export class FileTypeRejectedError extends PickedFileRejectedError {}

export const TOO_LARGE_KEY = "kumiko.widget.upload.too-large";

const STATUS_KEYS: Readonly<Record<number, string>> = {
  413: TOO_LARGE_KEY,
  415: "kumiko.widget.upload.invalid-type",
};

const SERVER_CODE_KEYS: Readonly<Record<string, string>> = {
  file_too_large: "kumiko.widget.upload.too-large",
  request_too_large: "kumiko.widget.upload.too-large",
  invalid_file_type: "kumiko.widget.upload.invalid-type",
  mime_mismatch: "kumiko.widget.upload.invalid-type",
  content_mismatch: "kumiko.widget.upload.invalid-type",
};

const GENERIC_KEY = "kumiko.widget.upload.error";

function uploadFailedKey(failure: FileUploadFailedError): string {
  if (failure.i18nKey !== undefined) return failure.i18nKey;
  const code = failure.fromServer ? (failure.message.split(":")[0]?.trim() ?? "") : "";
  return SERVER_CODE_KEYS[code] ?? STATUS_KEYS[failure.httpStatus ?? 0] ?? GENERIC_KEY;
}

/** i18n key for a failed upload. A key the server sent wins. Otherwise its error string starts with
 *  a stable code before the first ":"; the text after it is English and never shown, an unknown code
 *  gets the generic key. */
export function uploadErrorKey(cause: unknown): string {
  if (cause instanceof FileCountLimitError) return "kumiko.widget.upload.max-count";
  if (cause instanceof FileTooLargeError) return TOO_LARGE_KEY;
  if (cause instanceof FileTypeRejectedError) return "kumiko.widget.upload.rejected-type";
  return cause instanceof FileUploadFailedError ? uploadFailedKey(cause) : GENERIC_KEY;
}
