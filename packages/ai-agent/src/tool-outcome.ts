import type { ToolCallResult } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { WriteErrorInfo } from "@cosmicdrift/kumiko-framework/errors";
import { isSpecificErrorKey } from "./lib/tool-error-text.ts";
import type { CapturedWrite } from "./tool-dispatcher.ts";
import type { ToolTurnPayload, WrittenRecordKey } from "./types.ts";

export type ToolOutcomeExtras = Pick<
  ToolTurnPayload,
  | "writtenEntity"
  | "writtenRecords"
  | "errorI18nKey"
  | "errorParams"
  | "errorFieldCode"
  | "errorFieldPath"
  | "error"
  | "missingInputs"
>;

/** The machine-readable part of a failed dispatch, so the replayed tool_result can tell the model what kind of failure it was. */
export function toolFailureFacts(
  result: ToolCallResult,
): Pick<ToolTurnPayload, "errorCode" | "retryable" | "retryAfterSeconds"> {
  if (result.ok) return {};
  return {
    ...(result.code !== undefined && { errorCode: result.code }),
    ...(result.retryable === true && { retryable: true }),
    ...(result.retryAfterSeconds !== undefined && { retryAfterSeconds: result.retryAfterSeconds }),
  };
}

type ErrorParams = Readonly<Record<string, string | number>>;

/** Key of a string array naming missing inputs, at the top level of a write's result data or in a failure's `details`. */
export const AGENT_MISSING_INPUTS_FIELD = "missing" as const;
const HTTP_SERVER_ERROR = 500;

const MAX_MISSING_INPUTS = 20;
const MISSING_INPUT_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/** Only identifier-shaped names go into the hint line; on failures this is the only part of `details.missing` the model sees. */
export function missingInputsOf(source: unknown): readonly string[] {
  if (!isPlainRecord(source)) return [];
  const raw = source[AGENT_MISSING_INPUTS_FIELD];
  if (!Array.isArray(raw)) return [];
  const names = raw.filter(
    (item): item is string => typeof item === "string" && MISSING_INPUT_NAME.test(item),
  );
  return [...new Set(names)].slice(0, MAX_MISSING_INPUTS);
}

const INTERNAL_ERROR_CODE = "internal_error";
const MAX_ERROR_PARAMS = 10;
const MAX_ERROR_PARAM_LENGTH = 200;
const MAX_ERROR_FIELD_CODE_LENGTH = 64;
const MAX_ERROR_FIELD_PATH_LENGTH = 200;
// validationErrorFromZod names a top-level issue "(root)"; as a path it tells the model nothing.
const ZOD_ROOT_PATH = "(root)";

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function primitiveParamsOf(source: unknown): ErrorParams {
  if (!isPlainRecord(source)) return {};
  const params: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(source)) {
    if (Object.keys(params).length >= MAX_ERROR_PARAMS) break;
    if (typeof value === "string") params[key] = value.slice(0, MAX_ERROR_PARAM_LENGTH);
    else if (typeof value === "number" && Number.isFinite(value)) params[key] = value;
    else if (isStringArray(value)) params[key] = value.join(", ").slice(0, MAX_ERROR_PARAM_LENGTH);
  }
  return params;
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string")
  );
}

type FieldIssue = {
  readonly path?: string;
  readonly code?: string;
  readonly i18nKey?: string;
  readonly params?: unknown;
};

function fieldIssuesOf(details: unknown): readonly FieldIssue[] {
  if (!isPlainRecord(details) || !Array.isArray(details["fields"])) return [];
  return details["fields"].filter(isPlainRecord).map((issue) => ({
    ...(typeof issue["path"] === "string" &&
      issue["path"] !== ZOD_ROOT_PATH && { path: issue["path"] }),
    ...(typeof issue["code"] === "string" && { code: issue["code"] }),
    ...(typeof issue["i18nKey"] === "string" && { i18nKey: issue["i18nKey"] }),
    params: issue["params"],
  }));
}

function successOutcomeExtras(
  data: unknown,
  writtenEntityOf: (writeData: unknown) => string | undefined,
  writtenRecordsOf: (writeData: unknown) => readonly WrittenRecordKey[],
): ToolOutcomeExtras {
  const writtenEntity = writtenEntityOf(data);
  const writtenRecords = writtenRecordsOf(data);
  const missingInputs = missingInputsOf(data);
  return {
    ...(missingInputs.length > 0 && { missingInputs }),
    ...(writtenEntity !== undefined && { writtenEntity }),
    ...(writtenRecords.length > 0 && { writtenRecords }),
  };
}

function failureOutcomeExtras(error: WriteErrorInfo): ToolOutcomeExtras {
  const { code, i18nKey, i18nParams, details } = error;
  // Infrastructure failures carry internals in their message and details: the user gets the generic text only.
  if (code === INTERNAL_ERROR_CODE) return { error: "" };
  const issues = fieldIssuesOf(details);
  const specificIssue = issues.find((issue) => isSpecificErrorKey(issue.i18nKey ?? ""));
  const fieldIssue = specificIssue ?? issues.find((issue) => issue.code !== undefined);
  const fieldCode = fieldIssue?.code;
  const fieldPath = fieldIssue?.path;
  const errorI18nKey = specificIssue?.i18nKey ?? i18nKey;
  const errorParams = specificIssue
    ? primitiveParamsOf(specificIssue.params)
    : isSpecificErrorKey(i18nKey)
      ? { ...primitiveParamsOf(details), ...primitiveParamsOf(i18nParams) }
      : {};
  // Same line as the tool dispatch: from 500 on nothing of the failure reaches the model.
  const missingInputs = error.httpStatus < HTTP_SERVER_ERROR ? missingInputsOf(details) : [];
  return {
    ...(missingInputs.length > 0 && { missingInputs }),
    ...(errorI18nKey.length > 0 && { errorI18nKey }),
    ...(Object.keys(errorParams).length > 0 && { errorParams }),
    ...(fieldCode !== undefined && {
      errorFieldCode: fieldCode.slice(0, MAX_ERROR_FIELD_CODE_LENGTH),
    }),
    ...(fieldPath !== undefined && {
      errorFieldPath: fieldPath.slice(0, MAX_ERROR_FIELD_PATH_LENGTH),
    }),
  };
}

/** Facts of a write the dispatch result no longer carries: the entity it wrote and the framework's error key with params. */
export function toolOutcomeExtras(
  captured: CapturedWrite | undefined,
  writtenEntityOf: (writeData: unknown) => string | undefined,
  writtenRecordsOf: (writeData: unknown) => readonly WrittenRecordKey[] = () => [],
): ToolOutcomeExtras {
  if (captured === undefined) return {};
  return captured.isSuccess
    ? successOutcomeExtras(captured.data, writtenEntityOf, writtenRecordsOf)
    : failureOutcomeExtras(captured.error);
}
