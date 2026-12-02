import {
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";

export function passkeyRedisMissing(handlerName: string): WriteFailure {
  return writeFailure(
    new InternalError({
      message: `${handlerName} (passkey) requires ctx.services.redis for the single-use challenge`,
    }),
  );
}
