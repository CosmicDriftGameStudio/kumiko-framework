import { describe, expect, test } from "bun:test";
import { InternalError, writeFailure } from "../../errors/index.ts";
import { fileFailureResponseFor } from "../file-routes.ts";

const errorWithStatus = (httpStatus: number) => {
  const { error } = writeFailure(new InternalError({ message: "executor refused" }));
  return { ...error, httpStatus };
};

describe("fileFailureResponseFor", () => {
  test("a status declared by KumikoError subclasses is passed through", () => {
    const error = errorWithStatus(409);
    expect(fileFailureResponseFor(error)).toEqual({ status: 409, code: error.code });
  });

  test("a status outside that set falls back to 500", () => {
    const error = errorWithStatus(418);
    expect(fileFailureResponseFor(error)).toEqual({ status: 500, code: error.code });
  });

  test("a 404 from the executor is masked as not_found", () => {
    expect(fileFailureResponseFor(errorWithStatus(404))).toEqual({
      status: 404,
      code: "not_found",
    });
  });
});
