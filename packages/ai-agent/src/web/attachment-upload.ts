// @runtime client
// Multipart leg of the attach flow. `useQuery`/`useMutation` only speak the
// dispatcher's JSON `/api/query` and `/api/write` contracts — the
// framework's generic file-storage route (`POST /api/files`) takes a
// multipart body instead, so this is the one place ai-agent's web layer
// needs a raw, CSRF-aware `fetch`. Uses the double-submit-cookie convention
// (`readCsrfToken` + `CSRF_HEADER_NAME`).

import { CSRF_HEADER_NAME, readCsrfToken } from "@cosmicdrift/kumiko-renderer/live";
import * as z from "zod";
import { buildAttachUploadFields } from "../lib/attachment-state.ts";

function csrfHeaders(): Record<string, string> {
  const csrfToken = readCsrfToken();
  return csrfToken === undefined ? {} : { [CSRF_HEADER_NAME]: csrfToken };
}

type UploadErrorBody = { readonly error?: { readonly message?: string } };

const uploadedFileRefSchema = z.object({ id: z.uuid() });

/** Uploads `file` as a pending upload (no entityId) via the generic
 *  `POST /api/files` route and returns the fileRef id. The caller binds it to
 *  an attachment by passing that id as `fileRefId` to the `attach` write
 *  handler (via `useMutation(ATTACH_QN)`). Throws with a server-readable
 *  message on a non-2xx response; `UploadZone` surfaces it as the row's error
 *  line. */
export async function uploadAttachmentFile(file: File): Promise<string> {
  const fields = buildAttachUploadFields();
  const formData = new FormData();
  formData.append("file", file);
  formData.append("entityType", fields.entityType);
  formData.append("fieldName", fields.fieldName);

  const res = await fetch("/api/files", {
    method: "POST",
    credentials: "include",
    headers: csrfHeaders(),
    body: formData,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => undefined)) as UploadErrorBody | undefined;
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  }
  const uploaded = uploadedFileRefSchema.safeParse(await res.json().catch(() => undefined));
  if (!uploaded.success) {
    throw new Error("Upload response did not contain a file id");
  }
  return uploaded.data.id;
}
