import {
  buildFileUploadFormData,
  type FileRefTarget,
  fileRefIdFromUploadResponse,
} from "../../file-upload.ts";
import { CSRF_HEADER_NAME, readCsrfToken } from "../../live/index.ts";

export { type FileRefTarget, FileUploadFailedError } from "../../file-upload.ts";

/** Posts one file to the stack's file endpoint (double-submit CSRF) and returns the new FileRef id,
 *  or the claim handle when the server issued one (anonymous uploads), which a save must submit. */
export async function uploadFileRef(file: Blob, target?: FileRefTarget): Promise<string> {
  const csrf = readCsrfToken();
  const res = await fetch("/api/files", {
    method: "POST",
    body: buildFileUploadFormData({ file, ...target }),
    ...(csrf !== undefined && { headers: { [CSRF_HEADER_NAME]: csrf } }),
  });
  return fileRefIdFromUploadResponse(res);
}
