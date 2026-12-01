import {
  access,
  type BeforeTransactionResult,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  FrameworkReasons,
  InternalError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import {
  createFileRefFromUploadedBytes,
  type UploadedFileBytes,
  uploadFileBytesBeforeTransaction,
} from "@cosmicdrift/kumiko-framework/files";
import * as z from "zod";
import {
  BRANDING_LOGO_FILE_FIELD,
  BRANDING_LOGO_FILE_ID,
  BRANDING_LOGO_FILE_TYPE,
  LOGO_ACCEPTED_MIME,
  LOGO_MAX_BYTES,
} from "../constants.ts";
import { sniffLogoMimeType } from "../logo-format.ts";

// Stores the bytes as a FileRef only; setting branding:config:logo-file is the caller's next step.
export const logoStoreWrite = defineWriteHandler({
  name: "logo-store",
  schema: z.object({
    fileName: z.string().max(200),
    mimeType: z.enum(LOGO_ACCEPTED_MIME),
    // Raw bytes stay in-process: a handler payload is JSON on the wire and bytes would not survive it.
    data: z.instanceof(Uint8Array),
  }),
  access: { roles: access.system },
  agent: { expose: false },
  beforeTransactionWhenNested: "skip",
  description:
    "Internal: stores one png, jpeg or webp logo of at most 1 MB as a file reference after checking that the bytes match the declared type, and returns its id.",
  beforeTransaction: async (event, ctx): Promise<BeforeTransactionResult<UploadedFileBytes>> => {
    const { fileName, mimeType, data } = event.payload;
    if (sniffLogoMimeType(data) !== mimeType) {
      return writeFailure(
        new UnprocessableError(FrameworkReasons.fileRejected, {
          details: { error: "logo bytes do not match the declared image type" },
        }),
      );
    }
    return uploadFileBytesBeforeTransaction(ctx, {
      fileName,
      mimeType,
      data,
      maxSize: LOGO_MAX_BYTES,
    });
  },
  handler: async (event, ctx) => {
    if (event.prepared === undefined) {
      return writeFailure(
        new InternalError({ message: "branding logo-store: the upload phase did not run" }),
      );
    }
    const created = await createFileRefFromUploadedBytes(ctx, {
      ...event.prepared,
      entityType: BRANDING_LOGO_FILE_TYPE,
      entityId: BRANDING_LOGO_FILE_ID,
      fieldName: BRANDING_LOGO_FILE_FIELD,
    });
    if (!created.isSuccess) return created;
    return { isSuccess: true as const, data: { fileRefId: created.data.id } };
  },
});
