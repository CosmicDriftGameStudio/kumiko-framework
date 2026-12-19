import { describe, expect, test } from "bun:test";
import { buildFileUploadFormData, fileRefIdFromUploadReply } from "../file-upload.ts";
import { isSessionEndedCause } from "../session/session-ended.tsx";
import { uploadErrorKey } from "../upload-error-key.ts";

describe("buildFileUploadFormData", () => {
  const file = new File(["x"], "a.png", { type: "image/png" });

  test("carries file, entityType, entityId and fieldName", () => {
    const formData = buildFileUploadFormData({
      file,
      entityType: "order",
      entityId: "rec-1",
      fieldName: "photo",
    });
    expect(formData.get("entityType")).toBe("order");
    expect(formData.get("entityId")).toBe("rec-1");
    expect(formData.get("fieldName")).toBe("photo");
    expect((formData.get("file") as File).name).toBe("a.png");
  });

  test("leaves out the parts that are undefined", () => {
    const formData = buildFileUploadFormData({ file, entityType: "order", fieldName: "photo" });
    expect(formData.has("entityId")).toBe(false);
    expect(buildFileUploadFormData({ file }).has("entityType")).toBe(false);
  });

  test("an actionForm upload names the screen and carries no entityType", () => {
    const formData = buildFileUploadFormData({
      file,
      actionForm: "rental:screen:upload-standard-layout",
      fieldName: "belege",
    });
    expect(formData.get("actionForm")).toBe("rental:screen:upload-standard-layout");
    expect(formData.get("fieldName")).toBe("belege");
    expect(formData.has("entityType")).toBe(false);
    expect(buildFileUploadFormData({ file }).has("actionForm")).toBe(false);
  });
});

describe("fileRefIdFromUploadReply", () => {
  function refusalOf(status: number, json: unknown): unknown {
    try {
      return fileRefIdFromUploadReply(status, json);
    } catch (cause) {
      return cause;
    }
  }

  test("an ended session is recognised in the flat and in the nested answer", () => {
    const flat = { error: "not signed in", code: "unauthenticated" };
    const nested = {
      error: { code: "session_invalid", httpStatus: 401, message: "session revoked" },
    };
    expect(isSessionEndedCause(refusalOf(401, flat))).toBe(true);
    expect(isSessionEndedCause(refusalOf(401, nested))).toBe(true);
  });

  test("a nested refusal shows the general text, never the server's key", () => {
    const nested = {
      error: {
        code: "session_invalid",
        message: "session revoked",
        i18nKey: "auth.errors.sessionInvalid",
      },
    };
    expect(uploadErrorKey(refusalOf(401, nested))).toBe("kumiko.widget.upload.error");
  });

  test("a nested refusal that is not about the session does not end it", () => {
    const nested = { error: { code: "tenant_mismatch", message: "other tenant" } };
    expect(isSessionEndedCause(refusalOf(400, nested))).toBe(false);
  });
});
