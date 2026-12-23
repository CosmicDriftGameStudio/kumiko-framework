// Defined next to the field types so the renderer can derive the same picker list.
export {
  DEFAULT_IMAGE_FIELD_ACCEPT,
  effectiveFileFieldAccept,
} from "@cosmicdrift/kumiko-types/file-field-accept";

// Lives here (not in file-ref-entity.ts) so engine code can name the entity without importing
// a module that calls createEntity at load time.
export const FILE_REF_ENTITY_NAME = "fileRef";

export type FileMetadata = {
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
};

export type {
  FileStorageProvider,
  ReadStreamRange,
  SignedUrlOptions,
  WriteStreamOptions,
} from "@cosmicdrift/kumiko-types/file-storage-provider-types";

// Providers throw this when read() finds no object for a key, so callers can tell a permanently
// missing object from transient storage errors.
export class FileObjectMissingError extends Error {
  constructor(
    readonly storageKey: string,
    message = `file object not found: ${storageKey}`,
  ) {
    super(message);
    this.name = "FileObjectMissingError";
  }
}

export type FileValidationOptions = {
  /** "10mb"-style string or a byte count. */
  readonly maxSize?: string | number | undefined;
  readonly accept?: readonly string[] | undefined;
};

export function parseMaxSize(maxSize: string): number {
  const match = maxSize.match(/^(\d+)(kb|mb|gb)$/i);
  if (!match) throw new Error(`Invalid maxSize format: "${maxSize}". Use e.g. "10mb", "500kb".`);
  const value = Number(match[1]);
  const unit = (match[2] ?? "").toLowerCase();
  switch (unit) {
    case "kb":
      return value * 1024;
    case "mb":
      return value * 1024 * 1024;
    case "gb":
      return value * 1024 * 1024 * 1024;
    default:
      throw new Error(`Unknown unit: ${unit}`);
  }
}
