import { describe, expect, test } from "bun:test";
import {
  constraintOf,
  extractPgError,
  isRowLevelSecurityViolation,
  isTableAlreadyExists,
  isUniqueViolation,
} from "../pg-error.ts";

const serverError = (errno: string, constraint?: string) => ({
  code: "ERR_POSTGRES_SERVER_ERROR",
  errno,
  constraint,
});

describe("extractPgError", () => {
  const unique = { code: "23505", constraint_name: "uq" };
  const cyclic: { cause?: unknown } = {};
  cyclic.cause = cyclic;

  test.each<[string, unknown, ReturnType<typeof extractPgError>]>([
    ["a server error", serverError("23505", "uq"), unique],
    ["a wrapped one", { message: "wrapper", cause: serverError("23505", "uq") }, unique],
    ["one wrapped twice", { cause: { cause: serverError("23505", "uq") } }, unique],
    [
      "a client-side error code",
      { code: "ERR_POSTGRES_CONNECTION_CLOSED" },
      { code: "ERR_POSTGRES_CONNECTION_CLOSED", constraint_name: undefined },
    ],
    ["a cyclic cause chain", cyclic, null],
    ["no object", "nope", null],
  ])("%s", (_name, error, info) => {
    expect(extractPgError(error)).toEqual(info);
  });
});

test("the constraint is read from a server error", () => {
  expect(constraintOf(serverError("23505", "users_email_uq"))).toBe("users_email_uq");
});

describe("SQLSTATE predicates", () => {
  test("isUniqueViolation matches 23505 only", () => {
    expect(isUniqueViolation(serverError("23505"))).toBe(true);
    expect(isUniqueViolation(serverError("23503"))).toBe(false);
  });

  test("isTableAlreadyExists matches 42P07", () => {
    expect(isTableAlreadyExists(serverError("42P07"))).toBe(true);
  });

  test.each<[string, unknown, boolean]>([
    ["42501", serverError("42501"), true],
    ["42501 through a cause", { message: "wrapper", cause: serverError("42501") }, true],
    ["another SQLSTATE", serverError("23505"), false],
    ["a plain error", new Error("boom"), false],
    ["undefined", undefined, false],
  ])("isRowLevelSecurityViolation: %s", (_name, error, matches) => {
    expect(isRowLevelSecurityViolation(error)).toBe(matches);
  });
});
