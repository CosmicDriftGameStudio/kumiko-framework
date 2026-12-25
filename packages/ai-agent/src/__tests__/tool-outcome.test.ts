import { describe, expect, test } from "bun:test";
import type { CapturedWrite } from "../tool-dispatcher.ts";
import { missingInputsOf, toolOutcomeExtras } from "../tool-outcome.ts";

function failure(code: string, i18nKey: string): CapturedWrite {
  return {
    isSuccess: false,
    error: {
      code,
      httpStatus: 422,
      i18nKey,
      i18nParams: { name: "Ann" },
      message: "x",
      details: { reason: "locked", causeMessage: "select * from secret" },
    },
  };
}

describe("toolOutcomeExtras for a failed write", () => {
  test("a specific key keeps its params", () => {
    expect(
      toolOutcomeExtras(failure("unprocessable", "campaign:errors.locked"), () => undefined),
    ).toEqual({
      errorI18nKey: "campaign:errors.locked",
      errorParams: { name: "Ann", reason: "locked", causeMessage: "select * from secret" },
    });
  });

  test("a generic framework key carries no params", () => {
    expect(
      toolOutcomeExtras(failure("unprocessable", "errors.unprocessable"), () => undefined),
    ).toEqual({
      errorI18nKey: "errors.unprocessable",
    });
  });

  function validationFailure(fields: readonly Record<string, unknown>[]): CapturedWrite {
    return {
      isSuccess: false,
      error: {
        code: "validation_error",
        httpStatus: 422,
        i18nKey: "errors.validation",
        i18nParams: {},
        message: "x",
        details: { fields },
      },
    };
  }

  test("the first field issue with a specific key provides key, params and field code", () => {
    expect(
      toolOutcomeExtras(
        validationFailure([
          { path: "a", code: "generic", i18nKey: "errors.validation" },
          {
            path: "ops",
            code: "required_placeholder_removed",
            i18nKey: "templateResolver.errors.patch.requiredPlaceholderRemoved",
            params: { names: ["name", "date"], count: 2, nested: { x: 1 } },
          },
        ]),
        () => undefined,
      ),
    ).toEqual({
      errorI18nKey: "templateResolver.errors.patch.requiredPlaceholderRemoved",
      errorParams: { names: "name, date", count: 2 },
      errorFieldCode: "required_placeholder_removed",
      errorFieldPath: "ops",
    });
  });

  test("field issues with generic keys only add the field code and path", () => {
    expect(
      toolOutcomeExtras(
        validationFailure([
          { path: "ops.2.content", code: "invalid_union", i18nKey: "errors.validation" },
        ]),
        () => undefined,
      ),
    ).toEqual({
      errorI18nKey: "errors.validation",
      errorFieldCode: "invalid_union",
      errorFieldPath: "ops.2.content",
    });
  });

  test("a top-level issue carries no path", () => {
    const outcome = toolOutcomeExtras(
      validationFailure([{ path: "(root)", code: "invalid_type", i18nKey: "errors.validation" }]),
      () => undefined,
    );
    expect(outcome.errorFieldCode).toBe("invalid_type");
    expect(outcome.errorFieldPath).toBeUndefined();
  });

  test("an overlong field code is cut before it reaches the prompt", () => {
    const outcome = toolOutcomeExtras(
      validationFailure([{ path: "ops", code: "x".repeat(300), i18nKey: "errors.validation" }]),
      () => undefined,
    );
    expect(outcome.errorFieldCode).toBe("x".repeat(64));
  });

  test("an internal error carries no key, no params and no message", () => {
    expect(
      toolOutcomeExtras(failure("internal_error", "campaign:errors.locked"), () => undefined),
    ).toEqual({
      error: "",
    });
  });
});

describe("missing inputs", () => {
  const withDetails = (code: string, details: unknown, httpStatus = 422): CapturedWrite => ({
    isSuccess: false,
    error: {
      code,
      httpStatus,
      i18nKey: "errors.unprocessable",
      i18nParams: {},
      message: "x",
      details,
    },
  });

  test("a successful write result reports its top-level missing names", () => {
    const captured: CapturedWrite = {
      isSuccess: true,
      data: { id: "v1", missing: ["price", "mileage"] },
    };
    expect(toolOutcomeExtras(captured, () => undefined).missingInputs).toEqual([
      "price",
      "mileage",
    ]);
  });

  test("a failure reports details.missing", () => {
    expect(
      toolOutcomeExtras(withDetails("unprocessable", { missing: ["photos"] }), () => undefined)
        .missingInputs,
    ).toEqual(["photos"]);
  });

  test("an internal error reports nothing but the empty error", () => {
    expect(
      toolOutcomeExtras(withDetails("internal_error", { missing: ["photos"] }), () => undefined),
    ).toEqual({ error: "" });
  });

  test("a server failure with another code reports no missing names", () => {
    const serverFailure = withDetails("upstream_unavailable", { missing: ["photos"] }, 503);
    expect(toolOutcomeExtras(serverFailure, () => undefined).missingInputs).toBeUndefined();
  });

  test("no missing field, no extra", () => {
    const captured: CapturedWrite = { isSuccess: true, data: { id: "v1" } };
    expect(toolOutcomeExtras(captured, () => undefined)).toEqual({});
  });

  test("only identifier-like names pass, deduplicated and capped", () => {
    const many = Array.from({ length: 30 }, (_, index) => `field${index}`);
    expect(
      missingInputsOf({
        missing: [
          "price",
          "price",
          "Max Mustermann",
          "a@b.de",
          "line\nbreak",
          "1abc",
          "x".repeat(65),
          5,
          "ok.nested-name_1",
        ],
      }),
    ).toEqual(["price", "ok.nested-name_1"]);
    expect(missingInputsOf({ missing: many })).toHaveLength(20);
  });

  test.each([
    [undefined],
    [null],
    ["missing"],
    [{ missing: "price" }],
    [{ missing: { 0: "price" } }],
  ])("a non-list source yields nothing: %j", (source) => {
    expect(missingInputsOf(source)).toEqual([]);
  });
});
