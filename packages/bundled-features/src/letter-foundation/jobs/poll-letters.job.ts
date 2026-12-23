import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  LETTER_POLL_LIMIT_PER_RUN,
  LETTER_POLL_RUN_BUDGET_MS,
  LETTER_POLL_SAFETY_NET_LIMIT,
  LETTER_PREPARE_STALE_MS,
  LETTER_SENT_TRACKING_DAYS,
  LETTER_STATE,
  LETTER_STATE_TIMESTAMP_FIELD,
  LETTER_SUBMITTING_STALE_MS,
  type LetterState,
} from "../constants.ts";
import { type LetterRow, letterExecutor } from "../entity.ts";
import {
  isProductionWithLiveSwitchOff,
  LetterProviderBudgetExhaustedError,
  resolveLetterProvider,
} from "../provider-resolver.ts";
import { type PollProvider, pollLetter } from "./poll-one-letter.ts";

function warn(ctx: JobContext, message: string, letter: LetterRow, error: unknown): void {
  ctx.obs.log.warn(message, {
    letterId: letter.id,
    error: error instanceof Error ? error.message : "unknown",
  });
}

type PollFilter = {
  readonly field: string;
  readonly op: "gte" | "lte" | "eq";
  readonly value: string | null;
};
type PollGroup = {
  readonly statuses: readonly LetterState[];
  readonly where?: readonly PollFilter[];
  /** Provider requests one letter of the group costs; the group's budget buys that many fewer letters. */
  readonly requestsPerLetter?: number;
};

const POLL_SLOT_MS = 5 * 60_000;

function filtersOf(group: PollGroup) {
  return [{ field: "status", op: "in" as const, value: group.statuses }, ...(group.where ?? [])];
}

async function countOf(ctx: JobContext, group: PollGroup): Promise<number> {
  const counted = await letterExecutor.list(
    { filters: filtersOf(group), limit: 1, totalCount: true },
    ctx.systemUser,
    ctx.db,
  );
  return counted.total ?? 0;
}

/** One page of a group, sorted by id. The page changes with the five-minute slot, so with n letters and a
 *  budget of b every letter is asked within ceil(n/b) runs; no column or write per poll is needed.
 *  The page size is the budget left when the group starts, so a group behind a busy one can shift its pages. */
async function lettersOf(
  ctx: JobContext,
  group: PollGroup,
  limit: number,
): Promise<readonly LetterRow[]> {
  const filters = filtersOf(group);
  const pages = Math.max(1, Math.ceil((await countOf(ctx, group)) / limit));
  const slot = Math.floor(ctx.tz.now().epochMilliseconds / POLL_SLOT_MS);
  const found = await letterExecutor.list(
    { filters, sort: "id", sortDirection: "asc", limit, offset: (slot % pages) * limit },
    ctx.systemUser,
    ctx.db,
  );
  return found.rows;
}

function isPastDeadline(deadlineMs: number): boolean {
  return Temporal.Now.instant().epochMilliseconds > deadlineMs;
}

type PollRun = PollProvider & { readonly deadlineMs: number };

/** `spent` is the provider requests it budgeted, which is what the rest of the run has left to spend; `stopped` says the provider budget ran out. */
async function pollGroup(
  ctx: JobContext,
  run: PollRun,
  { group, budget }: { readonly group: PollGroup; readonly budget: number },
): Promise<{ readonly spent: number; readonly stopped: boolean }> {
  if (budget <= 0 || isPastDeadline(run.deadlineMs)) return { spent: 0, stopped: false };
  const requestsPerLetter = group.requestsPerLetter ?? 1;
  const letters = await lettersOf(ctx, group, Math.max(1, Math.floor(budget / requestsPerLetter)));
  let polled = 0;
  let stopped = false;
  for (const letter of letters) {
    if (isPastDeadline(run.deadlineMs)) break;
    polled += 1;
    try {
      await pollLetter(ctx, run, letter);
    } catch (error) {
      if (error instanceof LetterProviderBudgetExhaustedError) {
        stopped = true;
        break;
      }
      warn(ctx, "[letter-foundation:poll] a letter could not be updated", letter, error);
    }
  }
  return { spent: Math.min(budget, polled * requestsPerLetter), stopped };
}

export type PollOptions = {
  readonly limitPerRun?: number;
  /** How long after approval a letter still in `approved` is asked to be handed over again. */
  readonly approvedStaleMs: number;
  /** How long after approval a letter still in `approved` is failed instead of asked again. */
  readonly giveUpMs: number;
};

async function countLettersInFlight(ctx: JobContext, options: PollOptions): Promise<number> {
  let total = 0;
  for (const { group } of pollSteps(ctx.tz.now(), options, undefined)) {
    total += await countOf(ctx, group);
  }
  return total;
}

async function reportUntrackedLetters(ctx: JobContext, options: PollOptions): Promise<void> {
  const lettersInFlight = await countLettersInFlight(ctx, options);
  if (lettersInFlight === 0) {
    ctx.obs.log.info("[letter-foundation:poll] live switch off, skipping poll");
    return;
  }
  // These letters get no status updates while the switch is off and may outlive their tracking window.
  ctx.obs.log.warn("[letter-foundation:poll] live switch off, letters in flight are not tracked", {
    lettersInFlight,
  });
}

type PollStep = { readonly group: PollGroup; readonly cap: number };

// One definition for the poll and for the count of letters it would have handled.
function pollSteps(
  now: Temporal.Instant,
  options: PollOptions,
  lookupRequestsPerLetter: number | undefined,
): readonly PollStep[] {
  const limitPerRun = options.limitPerRun ?? LETTER_POLL_LIMIT_PER_RUN;
  const safetyNetBudget = Math.min(
    LETTER_POLL_SAFETY_NET_LIMIT,
    Math.max(1, Math.floor(limitPerRun / 4)),
  );
  const olderThan = (field: string, ms: number): PollFilter => ({
    field,
    op: "lte",
    value: now.subtract({ milliseconds: ms }).toString(),
  });
  const sentSince = now.subtract({ hours: LETTER_SENT_TRACKING_DAYS * 24 }).toString();
  return [
    {
      group: {
        statuses: [LETTER_STATE.submissionUnknown],
        requestsPerLetter: lookupRequestsPerLetter ?? 1,
      },
      cap: safetyNetBudget,
    },
    {
      group: {
        statuses: [LETTER_STATE.awaitingApproval],
        // Only letters the prepare job left untouched: prepared ones and ones with an issue would use up the budget.
        where: [
          olderThan("insertedAt", LETTER_PREPARE_STALE_MS),
          { field: "mergedFileRefId", op: "eq", value: null },
          { field: "preparationIssue", op: "eq", value: null },
        ],
      },
      cap: safetyNetBudget,
    },
    {
      group: {
        statuses: [LETTER_STATE.submitting],
        where: [
          olderThan(
            LETTER_STATE_TIMESTAMP_FIELD[LETTER_STATE.submitting],
            LETTER_SUBMITTING_STALE_MS,
          ),
        ],
      },
      cap: safetyNetBudget,
    },
    {
      group: {
        statuses: [LETTER_STATE.approved],
        where: [
          olderThan(LETTER_STATE_TIMESTAMP_FIELD[LETTER_STATE.approved], options.approvedStaleMs),
        ],
      },
      cap: safetyNetBudget,
    },
    { group: { statuses: [LETTER_STATE.accepted, LETTER_STATE.onHold] }, cap: limitPerRun },
    {
      group: {
        statuses: [LETTER_STATE.sent],
        where: [{ field: "sentAt", op: "gte", value: sentSince }],
      },
      cap: limitPerRun,
    },
  ];
}

/** Brings letters in flight up to date. Unknown and stuck handovers get a small budget of their own, so a
 *  provider outage that fills them cannot starve letters at the provider; the rest of the run goes to
 *  letters at the provider, then to sent ones still inside the tracking window. */
export async function pollLetters(ctx: JobContext, options: PollOptions): Promise<void> {
  const deadlineMs = Temporal.Now.instant().epochMilliseconds + LETTER_POLL_RUN_BUDGET_MS;
  // skip: production with the live switch off has no provider to ask; sending refuses on its own
  if (await isProductionWithLiveSwitchOff(ctx)) return reportUntrackedLetters(ctx, options);
  const { name, provider, capabilities } = await resolveLetterProvider(ctx);
  const run: PollRun = { name, provider, giveUpMs: options.giveUpMs, deadlineMs };
  const limitPerRun = options.limitPerRun ?? LETTER_POLL_LIMIT_PER_RUN;
  const steps = pollSteps(ctx.tz.now(), options, capabilities.lookupRequestsPerLetter);
  let budget = limitPerRun;
  for (const { group, cap } of steps) {
    const { spent, stopped } = await pollGroup(ctx, run, { group, budget: Math.min(cap, budget) });
    budget -= spent;
    // Groups that need no provider (stuck handovers, approved letters) still run after this one.
    if (stopped) {
      ctx.obs.log.info("[letter-foundation:poll] provider request budget spent, group stops early");
    }
  }
}
