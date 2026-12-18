import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type * as z from "zod";

// The decrypted text is not what this process sealed: re-reading it never helps, unlike a key service
// that is briefly unreachable.
export class SealedPayloadInvalidError extends InternalError {}

export function parseSealedPayload<S extends z.ZodType<{ readonly tenantId: string }>>(
  schema: S,
  plaintext: string,
  tenantId: TenantId,
  failureMessage: string,
): z.output<S> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(plaintext);
  } catch {
    decoded = undefined;
  }
  const parsed = schema.safeParse(decoded);
  if (!parsed.success || parsed.data.tenantId !== tenantId) {
    throw new SealedPayloadInvalidError({ message: failureMessage });
  }
  return parsed.data;
}
