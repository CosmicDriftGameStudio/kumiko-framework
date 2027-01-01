import { failField, type WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { passwordSchema } from "../password-policy.ts";

// Handlers that create an account take the password as optional input: whether it is
// required depends on loginMethods, which only the factory knows.
export const optionalNewPasswordSchema = passwordSchema.optional();

export type NewAccountPasswordMode = {
  readonly passwordless?: boolean;
  /** The mailed link is proof enough, so a password may be left out but is stored when given. */
  readonly passwordOptional?: boolean;
};

// A passwordless creation ignores a supplied password so no account ever gets a hash by accident.
export function newAccountPassword(
  mode: NewAccountPasswordMode,
  supplied: string | undefined,
):
  | { readonly ok: true; readonly password: string | undefined }
  | { readonly ok: false; readonly failure: WriteFailure } {
  if (mode.passwordless === true) return { ok: true, password: undefined };
  if (supplied === undefined && mode.passwordOptional !== true) {
    return {
      ok: false,
      failure: failField("password", "required", "errors.validation.required"),
    };
  }
  return { ok: true, password: supplied };
}
