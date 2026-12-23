import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import type { CreatedFileRef } from "@cosmicdrift/kumiko-framework/files";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { discardGeneratedFile, storeGeneratedFile } from "../../file-foundation/index.ts";
import { PDF_MIME_TYPE } from "../../shared/index.ts";
import { isAtProviderState } from "../accept-letter.ts";
import {
  LETTER_ENTITY,
  LETTER_FAILURE_REASON,
  LETTER_STATE,
  LETTER_STATE_OF_PROVIDER_STATE,
  LETTER_STATE_TIMESTAMP_FIELD,
  LetterErrors,
  LetterInternalHandlers,
  type LetterState,
} from "../constants.ts";
import type { LetterRow } from "../entity.ts";
import { isForeignProvider, LetterProviderBudgetExhaustedError } from "../provider-resolver.ts";
import { isLetterPrepared } from "../row-guards.ts";
import type { LetterProvider, LetterProviderStatus } from "../types.ts";
import {
  applyProviderStatus as apply,
  cancelOnMismatch,
  hasAddressMismatch,
} from "./address-mismatch.ts";

async function resolveUnknown(
  ctx: JobContext,
  provider: LetterProvider,
  letter: LetterRow,
): Promise<void> {
  // skip: this provider cannot be asked, a person decides with resolve-unknown
  if (provider.findByReference === undefined) return;
  const found = await provider.findByReference(letter.id);
  // skip: the provider does not know the letter (yet); it stays for a person
  if (found === null) return;
  if (found.kind === "accepted") {
    const result = await ctx.dispatch.write(LetterInternalHandlers.recordAcceptance, {
      letterId: letter.id,
      providerJobId: found.providerJobId,
      actualNet: found.actualNet,
      actualVat: found.actualVat,
      ...(found.recognizedAddress !== undefined && { recognizedAddress: found.recognizedAddress }),
      ...(found.cancelableUntil !== undefined && {
        cancelableUntil: found.cancelableUntil.toString(),
      }),
      ...(found.trackingNumber !== undefined && { trackingNumber: found.trackingNumber }),
    });
    if (!result.isSuccess)
      throw new Error(`record-acceptance rejected: ${JSON.stringify(result.error)}`);
    return;
  }
  const rejected = await ctx.dispatch.write(LetterInternalHandlers.recordRejection, {
    letterId: letter.id,
    failureReason: LETTER_FAILURE_REASON.rejectedByProvider,
    failureDetail: `${found.code}: ${found.message}`,
  });
  if (!rejected.isSuccess)
    throw new Error(`record-rejection rejected: ${JSON.stringify(rejected.error)}`);
}

async function discardProofs(ctx: JobContext, proofs: readonly CreatedFileRef[]): Promise<void> {
  for (const proof of proofs) await discardGeneratedFile(ctx, ctx.systemUser, proof);
}

async function storeProofs(
  ctx: JobContext,
  letter: LetterRow,
  status: LetterProviderStatus,
): Promise<readonly CreatedFileRef[]> {
  const alreadyStored = Array.isArray(letter.proofFileRefIds) && letter.proofFileRefIds.length > 0;
  if (alreadyStored || status.state !== "sent" || !status.proofs?.length) return [];
  const stored: CreatedFileRef[] = [];
  for (const proof of status.proofs) {
    const result = await storeGeneratedFile(ctx, ctx.systemUser, {
      fileName: proof.fileName,
      mimeType: PDF_MIME_TYPE,
      data: proof.content,
      attachTo: { entityType: LETTER_ENTITY, fieldName: "proofFileRefIds", entityId: letter.id },
    });
    if (!result.isSuccess) {
      await discardProofs(ctx, stored);
      throw new Error(`storing a proof failed: ${JSON.stringify(result.error)}`);
    }
    stored.push(result.data);
  }
  return stored;
}

function statusPayload(
  letter: LetterRow,
  status: LetterProviderStatus,
  target: LetterState,
  mismatch: boolean,
  proofFileRefIds: readonly string[],
): Record<string, unknown> {
  const reported = ["trackingNumber", "trackingStatus", "recognizedAddress"] as const;
  const changed = reported.filter(
    (field) => status[field] !== undefined && status[field] !== letter[field],
  );
  return {
    letterId: letter.id,
    ...(target !== letter.status && { to: target }),
    ...Object.fromEntries(changed.map((field) => [field, status[field]])),
    ...(proofFileRefIds.length > 0 && { proofFileRefIds }),
    ...(mismatch && letter.addressMismatch !== true && { addressMismatch: true }),
    ...(target === LETTER_STATE.failed && {
      failureReason: LETTER_FAILURE_REASON.failedAtProvider,
    }),
  };
}

async function pollAtProvider(
  ctx: JobContext,
  provider: LetterProvider,
  letter: LetterRow,
): Promise<void> {
  const jobId = letter.providerJobId;
  // skip: no provider order to ask about
  if (!jobId) return;
  const status = await provider.status(jobId);

  if (status.state === "not-found") {
    if (isAtProviderState(letter.status)) {
      await apply(ctx, {
        letterId: letter.id,
        to: LETTER_STATE.failed,
        failureReason: LETTER_FAILURE_REASON.notFoundAtProvider,
      });
    }
    return;
  }
  const target: LetterState = LETTER_STATE_OF_PROVIDER_STATE[status.state];
  const mismatch = hasAddressMismatch(
    letter,
    status.recognizedAddress ?? letter.recognizedAddress ?? undefined,
  );
  if (
    mismatch &&
    isAtProviderState(letter.status) &&
    (await cancelOnMismatch(ctx, provider, letter, jobId))
  ) {
    return;
  }

  const proofs = await storeProofs(ctx, letter, status);
  const payload = statusPayload(
    letter,
    status,
    target,
    mismatch,
    proofs.map((proof) => String(proof.id)),
  );
  if (Object.keys(payload).length <= 1) return;
  // The proofs are attached by the apply; when it does not happen they would stay behind as orphans.
  let applied = false;
  try {
    applied = await apply(ctx, payload);
  } finally {
    if (!applied) await discardProofs(ctx, proofs);
  }
}

async function dispatchForLetter(
  ctx: JobContext,
  handler: string,
  letterId: string,
): Promise<void> {
  const result = await ctx.dispatch.write(handler, { letterId });
  if (!result.isSuccess) {
    // A spent provider budget reaches the poll as a normal failure; rethrowing it typed lets the group stop.
    if (propertyOf(result.error.details, "reason") === LetterErrors.providerBusy) {
      throw new LetterProviderBudgetExhaustedError(0);
    }
    throw new Error(`${handler} rejected: ${JSON.stringify(result.error)}`);
  }
}

/** Hands a stuck handover to the same path as a handover without an answer, so its estimate is booked. */
function markStuckSubmission(ctx: JobContext, letter: LetterRow): Promise<void> {
  return dispatchForLetter(ctx, LetterInternalHandlers.markSubmissionUnknown, letter.id);
}

/** The poll never hands a letter over itself: a restart request goes through the submit job's queue,
 *  where it cannot run beside the first handover of the same letter. */
function requestHandoverRestart(ctx: JobContext, letter: LetterRow): Promise<void> {
  return dispatchForLetter(ctx, LetterInternalHandlers.requestHandoverRestart, letter.id);
}

/** The prepare job gave up on this letter (it left no preparation issue); a new run either prepares it or stores the issue. */
async function prepareAgain(ctx: JobContext, letter: LetterRow): Promise<void> {
  if (isLetterPrepared(letter) || letter.preparationIssue) return;
  await dispatchForLetter(ctx, LetterInternalHandlers.prepare, letter.id);
}

export type PollProvider = {
  readonly name: string;
  readonly provider: LetterProvider;
  readonly giveUpMs: number;
};

function isApprovedPast(ctx: JobContext, letter: LetterRow, ms: number): boolean {
  const approvedAt = letter[LETTER_STATE_TIMESTAMP_FIELD[LETTER_STATE.approved]];
  if (approvedAt === null || approvedAt === undefined) return false;
  return (
    Temporal.Instant.compare(
      Temporal.Instant.from(String(approvedAt)),
      ctx.tz.now().subtract({ milliseconds: ms }),
    ) <= 0
  );
}

/** A handover that stayed stuck past the give-up time ends the letter instead of asking again. */
async function giveUpOnStalledHandover(ctx: JobContext, letter: LetterRow): Promise<void> {
  const result = await ctx.dispatch.write(LetterInternalHandlers.recordRejection, {
    letterId: letter.id,
    failureReason: LETTER_FAILURE_REASON.handoverStalled,
  });
  if (!result.isSuccess) {
    throw new Error(`record-rejection rejected: ${JSON.stringify(result.error)}`);
  }
}

export async function pollLetter(
  ctx: JobContext,
  poll: PollProvider,
  letter: LetterRow,
): Promise<void> {
  const { provider } = poll;
  if (letter.status === LETTER_STATE.awaitingApproval) return prepareAgain(ctx, letter);
  if (letter.status === LETTER_STATE.submitting) return markStuckSubmission(ctx, letter);
  if (letter.status === LETTER_STATE.approved) {
    return isApprovedPast(ctx, letter, poll.giveUpMs)
      ? giveUpOnStalledHandover(ctx, letter)
      : requestHandoverRestart(ctx, letter);
  }
  if (isForeignProvider(letter, poll.name)) {
    ctx.obs.log.warn(
      "[letter-foundation:poll] a letter belongs to another provider and is left alone",
      {
        letterId: letter.id,
      },
    );
    return;
  }
  if (letter.status === LETTER_STATE.submissionUnknown) {
    return resolveUnknown(ctx, provider, letter);
  }
  return pollAtProvider(ctx, provider, letter);
}
