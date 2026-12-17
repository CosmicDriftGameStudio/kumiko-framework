import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { LifecycleAnnouncementDefinition, LifecycleMailStepDefinition } from "./options.ts";

const MS_PER_DAY = 86_400_000;
const ANNOUNCEMENT_STEP_ID_PREFIX = "announcement:";
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function parseLifecycleStartDate(startDate: string): Temporal.Instant {
  const instant = DATE_ONLY.test(startDate)
    ? Temporal.Instant.from(`${startDate}T00:00:00Z`)
    : Temporal.Instant.from(startDate);
  return instant;
}

export type LifecycleStepSelection = {
  readonly send: LifecycleMailStepDefinition | null;
  /** Due but older than the step to send: marked skipped so a pause never causes a burst. */
  readonly skip: readonly LifecycleMailStepDefinition[];
};

export function selectDueLifecycleStep(args: {
  readonly steps: readonly LifecycleMailStepDefinition[];
  readonly tenantCreatedAt: Temporal.Instant;
  readonly now: Temporal.Instant;
  readonly startDate: Temporal.Instant;
  readonly handledStepIds: ReadonlySet<string>;
}): LifecycleStepSelection {
  const { steps, tenantCreatedAt, now, startDate, handledStepIds } = args;
  if (Temporal.Instant.compare(tenantCreatedAt, startDate) < 0) return { send: null, skip: [] };

  const ageDays = (now.epochMilliseconds - tenantCreatedAt.epochMilliseconds) / MS_PER_DAY;
  const due = steps
    .filter((step) => step.afterDays <= ageDays && !handledStepIds.has(step.id))
    .sort((a, b) => a.afterDays - b.afterDays);
  // A step added later but earlier in the series than one already handled would arrive out of order.
  const latestHandledDay = Math.max(
    -1,
    ...steps.filter((step) => handledStepIds.has(step.id)).map((step) => step.afterDays),
  );
  const send = due.filter((step) => step.afterDays >= latestHandledDay).at(-1) ?? null;
  return { send, skip: due.filter((step) => step !== send) };
}

export function validateLifecycleSteps(steps: readonly LifecycleMailStepDefinition[]): void {
  const seen = new Set<string>();
  for (const step of steps) {
    if (step.id.trim() === "") throw new Error("lifecycle-mails: a step has an empty id");
    if (step.id.startsWith(ANNOUNCEMENT_STEP_ID_PREFIX)) {
      throw new Error(
        `lifecycle-mails: step id "${step.id}" may not start with "${ANNOUNCEMENT_STEP_ID_PREFIX}", it is reserved for announcements`,
      );
    }
    if (seen.has(step.id)) throw new Error(`lifecycle-mails: duplicate step id "${step.id}"`);
    seen.add(step.id);
    if (!Number.isFinite(step.afterDays) || step.afterDays < 0) {
      throw new Error(
        `lifecycle-mails: step "${step.id}" needs a finite afterDays >= 0, got ${step.afterDays}`,
      );
    }
  }
}

// Shares the step table; the prefix keeps an announcement apart from a series step of the same id.
export function announcementStepId(announcement: LifecycleAnnouncementDefinition): string {
  return `${ANNOUNCEMENT_STEP_ID_PREFIX}${announcement.id}`;
}

export function selectDueAnnouncements(args: {
  readonly announcements: readonly LifecycleAnnouncementDefinition[];
  readonly tenantCreatedAt: Temporal.Instant;
  readonly now: Temporal.Instant;
}): readonly LifecycleAnnouncementDefinition[] {
  const { announcements, tenantCreatedAt, now } = args;
  return announcements.filter((announcement) => {
    const from = parseLifecycleStartDate(announcement.sendFrom);
    const until = parseLifecycleStartDate(announcement.sendUntil);
    return (
      Temporal.Instant.compare(tenantCreatedAt, from) < 0 &&
      Temporal.Instant.compare(now, from) >= 0 &&
      Temporal.Instant.compare(now, until) < 0
    );
  });
}

export function validateLifecycleAnnouncements(
  announcements: readonly LifecycleAnnouncementDefinition[],
): void {
  const seen = new Set<string>();
  for (const { id, sendFrom, sendUntil } of announcements) {
    if (id.trim() === "") throw new Error("lifecycle-mails: an announcement has an empty id");
    if (seen.has(id)) throw new Error(`lifecycle-mails: duplicate announcement id "${id}"`);
    seen.add(id);
    const from = parseLifecycleStartDate(sendFrom);
    if (Temporal.Instant.compare(from, parseLifecycleStartDate(sendUntil)) >= 0) {
      throw new Error(`lifecycle-mails: announcement "${id}" needs sendFrom before sendUntil`);
    }
  }
}
