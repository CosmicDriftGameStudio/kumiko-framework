import type { AuthClaimsContext, AuthClaimsHookDef } from "@cosmicdrift/kumiko-types/handlers";
import type { DbTx } from "../db/connection.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";

import type { Logger } from "../logging/types.ts";
import { runInTxSavepoint } from "./tx-savepoint.ts";

// Shape the dispatcher (or a test harness) has to hand in: a way to build the
// per-hook context and the list of registered hooks. Staying off the
// Dispatcher/Registry types here keeps this utility trivially unit-testable —
// a fake `hooks` array + a stub `contextFactory` and you can assert the merge
// policy without spinning up Drizzle, Redis, or anything else.
export type ResolveAuthClaimsArgs = {
  readonly user: SessionUser;
  readonly hooks: readonly AuthClaimsHookDef[];
  readonly contextFactory: (user: SessionUser, tx?: DbTx) => AuthClaimsContext;
  // The calling handler's transaction. Each hook then runs in its own savepoint: a failed
  // statement would otherwise leave the whole transaction in 25P02 even though the error is caught.
  readonly tx?: DbTx;
  readonly log?: Logger;
  // A failing hook then fails the whole resolution instead of dropping its claim. For callers
  // whose answer would silently shrink without the claim (token requests); logins stay best effort.
  readonly strict?: boolean;
};

// Run every registered r.authClaims() hook and merge the results into a single
// claim record. Hooks run in parallel without `tx`; with `tx` each runs in its own
// savepoint and the savepoints of one transaction are serialized, so slow external
// I/O in a hook adds up while the login holds its pool connection.
//
// Key policy:
// - Auto-prefix: each key a hook returns is stored as `"<featureName>:<key>"`.
//   Cross-feature collisions are impossible by construction.
// - Same-feature duplicate key (two hooks in one feature both return the same
//   inner key, or one hook returns the same key twice): last-wins. Matches
//   the `{ ...payload.claims }` spread the JWT layer already does.
// - Reserved separator: we skip any key returned by a hook that itself
//   contains `":"` and log a warning. The separator is the framework's —
//   claim-returning code must own the *inner* name, not the prefix.
//
// Error policy: login and tenant switch are best effort. If a hook throws, the error is
// logged, that feature's claims don't end up in the record and the login still succeeds.
// With `strict` (token requests) the error is logged and the whole resolution fails.
// With `tx` this also holds when a hook catches a failed SQL statement itself and
// returns fallback claims: the aborted savepoint cannot be released, so that hook's
// claims are dropped and logged.
// A claim dropped that way narrows what ownership rules over claims return (fail-closed
// on reads); roles and field-access rules are unaffected.
export async function resolveAuthClaims(
  args: ResolveAuthClaimsArgs,
): Promise<Record<string, unknown>> {
  if (args.hooks.length === 0) return {};

  const runHook = hookRunnerFor(args);
  const results = await Promise.allSettled(args.hooks.map(runHook));

  const merged: Record<string, unknown> = {};
  for (let i = 0; i < results.length; i++) {
    const hook = args.hooks[i];
    if (!hook) continue;
    const result = results[i];
    if (!result) continue;
    if (result.status === "rejected") {
      // Logged here, not inside the hook runner: a savepoint release failure or a
      // contextFactory throw never reaches the hook body.
      args.log?.warn(
        args.strict
          ? "r.authClaims hook threw — failing the request"
          : "r.authClaims hook threw — dropping this feature's claims for this request",
        {
          featureName: hook.featureName,
          err: result.reason instanceof Error ? result.reason.message : String(result.reason),
        },
      );
      // The hook's own message stays in the log; callers see a fixed one.
      if (args.strict) {
        throw new InternalError({
          message: `r.authClaims hook of feature "${hook.featureName}" failed`,
          cause: result.reason,
        });
      }
      continue;
    }
    const claims = result.value;
    for (const [innerKey, value] of Object.entries(claims)) {
      if (innerKey.includes(":")) {
        args.log?.warn("r.authClaims return key contains reserved separator ':' — dropping", {
          featureName: hook.featureName,
          rejectedKey: innerKey,
        });
        continue;
      }
      // Typo / rename drift check: when the feature declared its claim
      // vocabulary via r.claimKey(), any hook return-key outside that
      // vocabulary is almost certainly a mistake (forgot to declare,
      // renamed one side but not the other). We still merge it — best-
      // effort matches the error policy — but log a warning so it surfaces.
      //
      // `declaredKeys` is undefined when the feature never called
      // r.claimKey(), keeping legacy hooks silent (opt-in to the check).
      if (hook.declaredKeys && !hook.declaredKeys.has(innerKey)) {
        args.log?.warn(
          "r.authClaims returned an inner-key that was not declared via r.claimKey()",
          { featureName: hook.featureName, undeclaredKey: innerKey },
        );
      }
      const prefixed = `${hook.featureName}:${innerKey}`;
      merged[prefixed] = value;
    }
  }
  return merged;
}

function hookRunnerFor(
  args: ResolveAuthClaimsArgs,
): (hook: AuthClaimsHookDef) => Promise<Record<string, unknown>> {
  const { user, contextFactory, tx } = args;
  if (!tx) {
    const ctx = contextFactory(user);
    return async (hook) => hook.fn(user, ctx);
  }
  return (hook) =>
    runInTxSavepoint(tx, (savepoint) => hook.fn(user, contextFactory(user, savepoint)));
}
