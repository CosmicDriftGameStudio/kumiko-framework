import { AsyncLocalStorage } from "node:async_hooks";
import type {
  ReservationHandle,
  ReservationRelease,
  WriteHandlerDef,
  WriteResult,
} from "@cosmicdrift/kumiko-types/handlers";
import type { SessionUser } from "../engine/types/index.ts";

import {
  InternalError,
  type WriteErrorInfo,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import { toWriteErrorInfo } from "../errors/write-error-info.ts";

import { createFallbackLogger } from "../logging/utils.ts";
import type { BatchCommand, DispatchContext } from "./dispatch-context.ts";
import { isMemberResolutionPrincipal } from "./dispatch-context-helpers.ts";
import { wrapToKumiko } from "./dispatcher-utils.ts";
import { buildHandlerContext } from "./handler-context.ts";
import { runPreHandlerGates } from "./pre-handler-gates.ts";
import type { WriteOrigin } from "./write-origin.ts";
import { effectiveWriteOrigin, rootWriteOrigin } from "./write-origin.ts";

type ReservationConfirm = ReservationHandle["confirmInTransaction"];

// What a command's pre-transaction phases leave for the handler run: the confirm, if the
// reservation settles inside the transaction, and the beforeTransaction phase's data.
export type ConsumedReservation = {
  readonly confirmInTransaction: ReservationConfirm | undefined;
  readonly prepared: unknown;
  // The payload the phases saw: parsing twice would hand the handler a different value wherever the schema generates one.
  readonly parsedPayload: unknown;
};

export function hasPreTransactionPhase(handler: WriteHandlerDef): boolean {
  return handler.reserveBeforeTransaction !== undefined || handler.beforeTransaction !== undefined;
}

// beforeTransactionWhenNested: "skip" lets the handler run nested without the phase and does the work itself.
// Boot validation rejects the option next to a reservation, so only beforeTransaction is skipped here.
function runsWithoutPhaseWhenNested(handler: WriteHandlerDef): boolean {
  return (
    handler.beforeTransactionWhenNested === "skip" && handler.reserveBeforeTransaction === undefined
  );
}

// For a run the top-level command did not prepare. A pre-transaction phase cannot run from inside an
// open transaction, and running without it would skip the reservation or the prepared data, so a
// nested ctx.dispatch.write of such a handler is rejected instead.
export function nestedPreTransactionDenial(
  handler: WriteHandlerDef,
  type: string,
): WriteResult | undefined {
  if (!hasPreTransactionPhase(handler) || runsWithoutPhaseWhenNested(handler)) return undefined;
  return writeFailure(
    new InternalError({
      message: `handler "${type}" has a pre-transaction phase (reserveBeforeTransaction/beforeTransaction) and cannot run as a nested write unless the top-level command ran it`,
    }),
  );
}

// One-shot permission per top-level command: the handler that reserved before the transaction
// consumes it on entry. A capped handler reached any other way (nested ctx.dispatch.write, writeAs, a
// second execution of the same type) finds it spent and is rejected instead of running unreserved.
const reservedForCommand = new AsyncLocalStorage<Map<string, ConsumedReservation>>();

export function runAsCommand<T>(
  reserved: { readonly type: string; readonly reservation: ConsumedReservation } | undefined,
  fn: () => Promise<T>,
) {
  const store = new Map<string, ConsumedReservation>();
  if (reserved) store.set(reserved.type, reserved.reservation);
  return reservedForCommand.run(store, fn);
}

export function consumeReservation(type: string): ConsumedReservation | undefined {
  const store = reservedForCommand.getStore();
  const reservation = store?.get(type);
  store?.delete(type);
  return reservation;
}

export type PreTransactionReservations =
  | {
      readonly isSuccess: true;
      readonly reservedCommands: ReadonlyMap<number, ConsumedReservation>;
      releaseAll(): Promise<void>;
    }
  | { readonly isSuccess: false; readonly error: WriteErrorInfo; readonly failedIndex: number };

function toReservationHandle(
  taken: ReservationRelease | ReservationHandle | undefined,
): ReservationHandle | undefined {
  if (taken === undefined) return undefined;
  if (typeof taken === "function") {
    return { release: taken, confirmInTransaction: async () => {} };
  }
  return taken;
}

async function releaseAll(ctx: DispatchContext, releases: readonly ReservationRelease[]) {
  const log = createFallbackLogger("dispatcher", ctx.appContext.log);
  for (const release of [...releases].reverse()) {
    try {
      await release();
    } catch (error) {
      log.error("releasing a pre-transaction phase failed", { error });
    }
  }
}

type PreparedCommand =
  { readonly isSuccess: true; readonly reservation: ConsumedReservation } | WriteFailure;

// Same gates as the in-transaction run, but before any transaction: a caller who is rate limited,
// denied or sends an invalid payload never reserves or prepares anything, so a rejected request
// cannot consume capacity or trigger external calls. Every release is pushed as soon as it exists,
// so a later failure or throw still frees it.
async function prepareCommand(
  ctx: DispatchContext,
  handler: WriteHandlerDef,
  { type, payload }: BatchCommand,
  user: SessionUser,
  inheritedOrigin: WriteOrigin | undefined,
  releases: ReservationRelease[],
): Promise<PreparedCommand> {
  const gates = await runPreHandlerGates(ctx, handler, type, payload, user, "charge");
  if (!gates.isSuccess) return gates;

  const origin = effectiveWriteOrigin(rootWriteOrigin(ctx.registry, type, user), inheritedOrigin);
  const event = { type, payload: gates.payload, user };

  let confirmInTransaction: ReservationConfirm | undefined;
  if (handler.reserveBeforeTransaction) {
    const reservationContext = await buildHandlerContext(ctx, type, user, origin, {
      phase: "reservation",
    });
    const handle = toReservationHandle(
      await handler.reserveBeforeTransaction(event, reservationContext),
    );
    if (handle) releases.push(handle.release);
    confirmInTransaction = handle?.confirmInTransaction;
  }

  let prepared: unknown;
  if (handler.beforeTransaction) {
    const phaseContext = await buildHandlerContext(ctx, type, user, origin, {
      phase: "beforeTransaction",
    });
    const phase = await handler.beforeTransaction(event, phaseContext);
    if (!phase.isSuccess) return { isSuccess: false, error: phase.error };
    if (phase.release) releases.push(phase.release);
    prepared = phase.data;
  }

  return {
    isSuccess: true,
    reservation: { confirmInTransaction, prepared, parsedPayload: gates.payload },
  };
}

export async function reserveBeforeTransaction(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
  user: SessionUser,
  inheritedOrigin: WriteOrigin | undefined,
): Promise<PreTransactionReservations> {
  const releases: ReservationRelease[] = [];
  const reservedCommands = new Map<number, ConsumedReservation>();

  if (isMemberResolutionPrincipal(user))
    return { isSuccess: true, reservedCommands, releaseAll: async () => {} };

  for (const [index, command] of commands.entries()) {
    try {
      const handler = ctx.registry.getWriteHandler(command.type);
      if (!handler || !hasPreTransactionPhase(handler)) continue;

      const outcome = await prepareCommand(ctx, handler, command, user, inheritedOrigin, releases);
      if (!outcome.isSuccess) {
        await releaseAll(ctx, releases);
        return { isSuccess: false, error: outcome.error, failedIndex: index };
      }
      reservedCommands.set(index, outcome.reservation);
    } catch (error) {
      await releaseAll(ctx, releases);
      return { isSuccess: false, error: toWriteErrorInfo(wrapToKumiko(error)), failedIndex: index };
    }
  }

  return { isSuccess: true, reservedCommands, releaseAll: () => releaseAll(ctx, releases) };
}
