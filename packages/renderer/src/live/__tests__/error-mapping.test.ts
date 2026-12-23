import { describe, expect, spyOn, test } from "bun:test";
import { buildAbortError, buildNetworkError, mapServerError } from "../error-mapping.ts";

const notFound = {
  code: "not_found",
  httpStatus: 404,
  i18nKey: "errors.notFound",
  message: "not found",
};

const serverError = (code: string, httpStatus: number, details?: Record<string, unknown>) => ({
  code,
  httpStatus,
  i18nKey: "errors.x",
  message: "x",
  ...(details && { details }),
});

describe("mapServerError", () => {
  test("maps a minimal error envelope 1:1", () => {
    expect(mapServerError(notFound)).toEqual({ ...notFound });
  });

  test("preserves i18nParams and requestId when present", () => {
    const mapped = mapServerError({
      ...notFound,
      i18nParams: { entity: "order", id: "42" },
      requestId: "req-abc",
      timestamp: "2026-04-22T10:00:00Z", // intentionally dropped
    });

    expect(mapped.i18nParams).toEqual({ entity: "order", id: "42" });
    expect(mapped.requestId).toBe("req-abc");
    expect("timestamp" in mapped).toBe(false);
  });

  test("maps validation-error with fields array, preserving path/code/i18nKey/params", () => {
    const title = {
      path: "title",
      code: "too_small",
      i18nKey: "errors.validation.too_small",
      params: { minimum: 3 },
    };
    const taskTitle = {
      path: "tasks.0.title",
      code: "invalid_type",
      i18nKey: "errors.validation.invalid_type",
    };
    const mapped = mapServerError(
      serverError("validation_error", 400, { fields: [title, taskTitle] }),
    );

    const fields = mapped.details?.fields;
    expect(fields).toHaveLength(2);
    expect(fields?.[0]).toEqual({ ...title });
    expect(fields?.[1]).toEqual({ ...taskTitle });
  });

  // A defensive parse: a garbled entry is dropped instead of rendering undefined fields in the
  // UI. Every drop warns (ops-visible contract break), so the three warns are asserted.
  test("skips malformed field entries — stricter than the server, by design", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const mapped = mapServerError(
        serverError("validation_error", 400, {
          fields: [
            { path: "ok", code: "bad", i18nKey: "k" },
            { path: "missing-code" }, // malformed
            null,
            "not-even-an-object",
          ],
        }),
      );

      expect(mapped.details?.fields).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalledTimes(3);
    } finally {
      warnSpy.mockRestore();
    }
  });

  // Rate-limit, version-conflict etc. carry details of unknown shape: don't transform them.
  test("passes through non-validation details unchanged", () => {
    const mapped = mapServerError(serverError("version_conflict", 409, { expected: 5, actual: 7 }));
    expect(mapped.details).toEqual({ expected: 5, actual: 7 });
  });

  test("omits details entirely when server sent none", () => {
    expect("details" in mapServerError(serverError("internal", 500))).toBe(false);
  });
});

describe("buildNetworkError", () => {
  test("code + httpStatus=0 signal 'never reached server'", () => {
    const err = buildNetworkError(new Error("ECONNREFUSED"));
    expect(err.code).toBe("network_error");
    expect(err.httpStatus).toBe(0);
    expect(err.message).toBe("ECONNREFUSED");
  });

  test("handles non-Error causes gracefully", () => {
    const err = buildNetworkError("string reason");
    expect(err.message).toBe("string reason");

    const fromNull = buildNetworkError(null);
    expect(fromNull.message).toBe("network error"); // fallback
  });
});

describe("buildAbortError", () => {
  test("distinct code 'aborted' for user-triggered cancel", () => {
    const err = buildAbortError();
    expect(err.code).toBe("aborted");
    expect(err.httpStatus).toBe(0);
  });
});

describe("mapServerError — field names of a reasoned denial", () => {
  test("a field-approval denial keeps its field names as issues of that reason", () => {
    const mapped = mapServerError({
      code: "access_denied",
      httpStatus: 403,
      i18nKey: "errors.access.fieldApprovalRequired",
      message: "x",
      details: { reason: "field_approval_required", entity: "contact", fields: ["iban"] },
    });

    expect(mapped.details).toEqual({
      reason: "field_approval_required",
      entity: "contact",
      fields: [
        {
          path: "iban",
          code: "field_approval_required",
          i18nKey: "errors.access.fieldApprovalRequired",
        },
      ],
    });
  });
});
