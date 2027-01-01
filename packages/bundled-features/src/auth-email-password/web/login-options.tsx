import { useOptionalDispatcher, useQuery } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { AuthQueries, type LoginMethod } from "./constants.ts";

export type LoginOptions = {
  readonly passwordReset: boolean;
  readonly accountUnlock: boolean;
  readonly loginMethods?: readonly LoginMethod[];
  readonly passkey?: boolean;
  readonly emailChange?: boolean;
};

// Unknown methods (no dispatcher, failed query) count as "password": that is the default and the safe fallback.
export function isPasswordlessApp(options: LoginOptions | null): boolean {
  return options?.loginMethods !== undefined && !options.loginMethods.includes("password");
}

// Invited people of such an app set no password: the mail link already proved the address.
export function offersLoginCode(options: LoginOptions | null): boolean {
  return options?.loginMethods?.includes("code") === true;
}

type LoginOptionsChildren = (options: LoginOptions | null) => ReactNode;

function QueriedLoginOptions({ children }: { readonly children: LoginOptionsChildren }): ReactNode {
  const { data, loading } = useQuery<LoginOptions>(AuthQueries.loginOptions, {});
  return loading ? null : children(data);
}

// Renders nothing until login-options has answered, so a passwordless app never flashes the
// password form. Without a mounted dispatcher (standalone mounts, tests) the query is skipped.
export function WithLoginOptions({
  children,
}: {
  readonly children: LoginOptionsChildren;
}): ReactNode {
  const dispatcher = useOptionalDispatcher();
  return dispatcher === undefined ? (
    children(null)
  ) : (
    <QueriedLoginOptions>{children}</QueriedLoginOptions>
  );
}
