import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import { runnerCanBeginTransaction, transaction } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";
import {
  deleteLoginLinksOfUser,
  deletePendingEmailChange,
  markCredentialsChangedAndSettle,
} from "../shared/index.ts";
import { EXT_CREDENTIAL_REVOKER, isCredentialRevoker } from "./types.ts";

export async function revokeAllUserCredentials(
  registry: Registry,
  runner: DbRunner,
  userId: string,
  options: {
    readonly keepSessionId?: string | undefined;
    // Marks the credentials epoch so in-flight login tokens die too; without Redis only stored credentials are revoked.
    readonly redis?: Redis | undefined;
    // Inside a handler transaction the revoke is not committed yet when the epoch is first marked, so a login that
    // read the old state before the commit could still mint afterwards; marking again after the commit closes that.
    // Set by an account claim: the tokens its own request issues carry it, see credentials-epoch.ts.
    readonly claimId?: string | undefined;
    readonly afterCommit?: ((hook: () => Promise<void>) => void) | undefined;
  },
): Promise<void> {
  const revokers = registry.getExtensionUsages(EXT_CREDENTIAL_REVOKER).map((usage) => {
    if (!isCredentialRevoker(usage.options)) {
      throw new Error(
        `credentialRevoker usage "${usage.entityName}" of feature "${usage.featureName ?? "unknown"}" has no revokeAllForUser function`,
      );
    }
    return usage.options;
  });

  const runAll = async (target: DbRunner): Promise<void> => {
    for (const revoker of revokers) {
      await revoker.revokeAllForUser(target, userId, {
        keepSessionId: options.keepSessionId,
        registry,
      });
    }
  };

  if (runnerCanBeginTransaction(runner)) {
    await transaction(runner, (tx) => runAll(tx));
  } else {
    await runAll(runner);
  }
  const { redis, afterCommit, claimId } = options;
  if (!redis) return;
  const killMailedLinks = async (): Promise<void> => {
    // The epoch marker lasts a day, a login link far longer.
    await deleteLoginLinksOfUser(redis, userId);
    await deletePendingEmailChange(redis, userId);
    await markCredentialsChangedAndSettle(redis, userId, claimId);
  };
  await killMailedLinks();
  // Repeated after the commit: a link issued between the first delete and the commit must not survive.
  afterCommit?.(killMailedLinks);
}
