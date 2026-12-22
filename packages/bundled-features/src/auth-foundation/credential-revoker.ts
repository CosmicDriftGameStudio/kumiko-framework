import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";
import {
  deleteLoginLinksOfUser,
  deletePendingEmailChange,
  markCredentialsChanged,
  markCredentialsChangedAndSettle,
  runInTransactionIfPool,
  validatedExtensionOptions,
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
  const revokers = validatedExtensionOptions(registry, EXT_CREDENTIAL_REVOKER, isCredentialRevoker);

  const runAll = async (target: DbRunner): Promise<void> => {
    for (const revoker of revokers) {
      await revoker.revokeAllForUser(target, userId, {
        keepSessionId: options.keepSessionId,
        registry,
      });
    }
  };

  const { redis, afterCommit, claimId } = options;
  // Marked before the revokers too: a grant that commits after a revoker looked for it carries an
  // issue time from before this marker and is refused wherever it is redeemed.
  if (redis) await markCredentialsChanged(redis, userId, Date.now(), claimId);
  await runInTransactionIfPool(runner, runAll);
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
