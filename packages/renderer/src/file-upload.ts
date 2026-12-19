import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

/** What React Native's FormData accepts in place of a Blob: a file on the device by its uri. */
export type DeviceFilePart = {
  readonly uri: string;
  readonly name: string;
  readonly type: string;
};

export type FileUploadFormDataInput = {
  readonly file: Blob | DeviceFilePart;
  readonly entityType?: string | undefined;
  readonly entityId?: string | undefined;
  readonly fieldName?: string | undefined;
  /** File sub-field of the embedded `fieldName`. */
  readonly subField?: string | undefined;
  /** Screen QN of an actionForm: the upload is pending for that form's field, not for an entity. */
  readonly actionForm?: string | undefined;
  /** Plain file name for clients whose multipart encoding mangles it (React Native percent-encodes it). */
  readonly fileName?: string | undefined;
};

export type FileRefTarget = Pick<
  FileUploadFormDataInput,
  "entityType" | "entityId" | "fieldName" | "subField" | "actionForm"
>;

export function buildFileUploadFormData(input: FileUploadFormDataInput): FormData {
  const formData = new FormData();
  // @cast-boundary third-party-type-gap React Native's FormData takes a `{ uri, name, type }` part (verified on device); the DOM types only know Blob
  formData.append("file", input.file as Blob);
  if (input.entityType !== undefined) formData.append("entityType", input.entityType);
  if (input.entityId !== undefined) formData.append("entityId", input.entityId);
  if (input.fieldName !== undefined) formData.append("fieldName", input.fieldName);
  if (input.subField !== undefined) formData.append("subField", input.subField);
  if (input.actionForm !== undefined) formData.append("actionForm", input.actionForm);
  if (input.fileName !== undefined) formData.append("fileName", input.fileName);
  return formData;
}

/** Carries the server's own `error` message when the upload endpoint sent one. */
export class FileUploadFailedError extends Error {
  constructor(
    message: string,
    readonly fromServer: boolean,
    readonly httpStatus?: number,
    readonly code?: string,
    /** The server's own explanation, e.g. why the app locked uploads. */
    readonly i18nKey?: string,
  ) {
    super(message);
  }
}

/** The new FileRef id from the upload endpoint's answer, or the claim handle when the server
 *  issued one (anonymous uploads), which a save must submit. */
export function fileRefIdFromUploadReply(status: number, json: unknown): string {
  const id = propertyOf(json, "id");
  const handle = propertyOf(json, "handle");
  if (status < 200 || status >= 300 || typeof id !== "string") {
    // The upload route answers flat ({ error: "…", code }); the auth layer in front of it nests the
    // same fields ({ error: { message, code } }), e.g. when the session has ended. Its i18nKey is left
    // out: most of those keys have no text in the client, and the field would show the key itself.
    const error = propertyOf(json, "error");
    const source = typeof error === "string" ? json : error;
    const message = typeof error === "string" ? error : propertyOf(error, "message");
    const code = propertyOf(source, "code");
    const i18nKey = propertyOf(json, "i18nKey");
    throw typeof message === "string"
      ? new FileUploadFailedError(
          message,
          true,
          status,
          typeof code === "string" ? code : undefined,
          typeof i18nKey === "string" ? i18nKey : undefined,
        )
      : new FileUploadFailedError(`upload failed (${status})`, false, status);
  }
  return typeof handle === "string" ? handle : id;
}

export async function fileRefIdFromUploadResponse(res: Response): Promise<string> {
  return fileRefIdFromUploadReply(res.status, await res.json().catch(() => ({})));
}
