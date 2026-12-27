import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  isKumikoError,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { type HandlerContract, qualifiedNameOf } from "@cosmicdrift/kumiko-types/handler-contract";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import type { GrantedEventPayload } from "./claim-grant.ts";
import { AdRewardFailureReasons } from "./constants.ts";
import type { GrantedHook } from "./options.ts";

type RejectedWrite = { readonly handler: string; readonly cause: string };

const ACCESS_DENIED = "access_denied";

function rejectedWriteFailure(placement: string, { handler, cause }: RejectedWrite) {
  const remedy =
    cause === ACCESS_DENIED
      ? "After a video the reward runs as the system user: give the handler SYSTEM_ROLE or call a function instead of a handler."
      : "A reward cannot book past a failed write: fix the call, or do not make it when there is nothing to do.";
  return writeFailure(
    new UnprocessableError(AdRewardFailureReasons.rewardWriteRejected, {
      message: `ad-reward: the reward of placement "${placement}" was refused a write to "${handler}" (${cause}). ${remedy}`,
      details: { handler, cause },
    }),
  );
}

/**
 * Runs a reward so that a refused `ctx.dispatch.write`/`writeAs` fails it even when the reward does
 * not look at the result: the refused write is rolled back alone, so the claim would otherwise be
 * confirmed with nothing booked.
 */
export async function runReward(
  ctx: HandlerContext,
  reward: GrantedHook,
  claim: GrantedEventPayload,
): Promise<WriteFailure | undefined> {
  const rejected: RejectedWrite[] = [];
  async function watch(
    target: string | HandlerContract,
    write: () => Promise<WriteResult>,
  ): Promise<WriteResult> {
    const handler = qualifiedNameOf(target);
    try {
      const result = await write();
      if (!result.isSuccess) rejected.push({ handler, cause: result.error.code });
      return result;
    } catch (e) {
      // a denied identity switch throws instead of returning a failure
      if (isKumikoError(e)) rejected.push({ handler, cause: e.code });
      throw e;
    }
  }
  const dispatch: HandlerContext["dispatch"] = {
    ...ctx.dispatch,
    write: new Proxy(ctx.dispatch.write, {
      apply: (write, self, args: [string | HandlerContract, unknown]) =>
        watch(args[0], () => Reflect.apply(write, self, args)),
    }),
    writeAs: new Proxy(ctx.dispatch.writeAs, {
      apply: (writeAs, self, args: [unknown, string | HandlerContract, unknown]) =>
        watch(args[1], () => Reflect.apply(writeAs, self, args)),
    }),
  };
  try {
    const failure = await reward({ ...ctx, dispatch }, claim);
    const [first] = rejected;
    return first === undefined ? failure : rejectedWriteFailure(claim.placement, first);
  } catch (e) {
    const [first] = rejected;
    if (first === undefined) throw e;
    return rejectedWriteFailure(claim.placement, first);
  }
}
