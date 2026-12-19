import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";

type UnprocessableDetails = NonNullable<
  ConstructorParameters<typeof UnprocessableError>[1]
>["details"];

export function unprocessable(
  reason: string,
  i18nKey: string,
  details?: UnprocessableDetails,
  i18nParams?: Record<string, string | number>,
): WriteFailure {
  return writeFailure(
    new UnprocessableError(reason, {
      i18nKey,
      ...(details !== undefined && { details }),
      ...(i18nParams !== undefined && { i18nParams }),
    }),
  );
}
