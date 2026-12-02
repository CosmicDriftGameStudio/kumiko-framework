import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";

// Second factors (TOTP, e-mail code, passkeys) belong to whoever set them up. When a mailed code
// proves the mailbox of an account whose address was never confirmed, that person may be an
// attacker who registered the victim's address first, so the factors are removed. Providers
// (auth-mfa, auth-passkey) register this extension; it is declared by the `user` feature because
// every stack that mounts a factor mounts `user`, which auth-foundation is not guaranteed to be.
export const EXT_ACCOUNT_CLAIM_CLEANUP = "accountClaimCleanup" as const;

export type AccountClaimCleanup = {
  readonly removeFactorsOfUser: (runner: DbRunner, userId: string) => Promise<number>;
};

export function isAccountClaimCleanup(o: unknown): o is AccountClaimCleanup {
  return (
    typeof o === "object" &&
    o !== null &&
    "removeFactorsOfUser" in o &&
    typeof o.removeFactorsOfUser === "function"
  );
}

export async function removeFactorsOfClaimedAccount(
  registry: Pick<Registry, "getExtensionUsages">,
  runner: DbRunner,
  userId: string,
): Promise<void> {
  for (const usage of registry.getExtensionUsages(EXT_ACCOUNT_CLAIM_CLEANUP)) {
    if (!isAccountClaimCleanup(usage.options)) {
      throw new Error(
        `accountClaimCleanup usage "${usage.entityName}" of feature "${usage.featureName ?? "unknown"}" has no removeFactorsOfUser function`,
      );
    }
    await usage.options.removeFactorsOfUser(runner, userId);
  }
}

declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [EXT_ACCOUNT_CLAIM_CLEANUP]: AccountClaimCleanup;
  }
}
