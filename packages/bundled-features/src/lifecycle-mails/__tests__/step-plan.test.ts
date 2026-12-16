import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  parseLifecycleStartDate,
  selectDueAnnouncements,
  selectDueLifecycleStep,
  validateLifecycleAnnouncements,
  validateLifecycleSteps,
} from "../step-plan.ts";

const STEPS = [
  { id: "welcome", afterDays: 0, notificationType: "app:notify:welcome" },
  { id: "tips", afterDays: 4, notificationType: "app:notify:tips" },
  { id: "offer", afterDays: 30, notificationType: "app:notify:offer" },
] as const;

const CREATED = Temporal.Instant.from("2030-02-01T12:00:00Z");
const START = parseLifecycleStartDate("2030-01-01");
const atDay = (days: number) => CREATED.add({ hours: days * 24 });

function select(overrides: {
  days: number;
  handled?: readonly string[];
  created?: Temporal.Instant;
  start?: Temporal.Instant;
}) {
  return selectDueLifecycleStep({
    steps: STEPS,
    tenantCreatedAt: overrides.created ?? CREATED,
    now: atDay(overrides.days),
    startDate: overrides.start ?? START,
    handledStepIds: new Set(overrides.handled ?? []),
  });
}

describe("selectDueLifecycleStep", () => {
  test("a new tenant gets the day-0 step only", () => {
    const { send, skip } = select({ days: 0 });
    expect(send?.id).toBe("welcome");
    expect(skip).toEqual([]);
  });

  test("nothing is due before the next step's day", () => {
    expect(select({ days: 3, handled: ["welcome"] }).send).toBeNull();
  });

  test("after a long pause only the newest due step is sent, older ones are skipped", () => {
    const { send, skip } = select({ days: 40 });
    expect(send?.id).toBe("offer");
    expect(skip.map((step) => step.id)).toEqual(["welcome", "tips"]);
  });

  test("handled steps are neither sent nor skipped again", () => {
    const { send, skip } = select({ days: 40, handled: ["welcome", "tips", "offer"] });
    expect(send).toBeNull();
    expect(skip).toEqual([]);
  });

  test("a tenant created before the start date gets nothing", () => {
    const { send, skip } = select({
      days: 40,
      created: Temporal.Instant.from("2029-12-31T23:59:59Z"),
    });
    expect(send).toBeNull();
    expect(skip).toEqual([]);
  });

  test("a full ISO instant works as start date", () => {
    const start = parseLifecycleStartDate("2030-02-01T12:00:00Z");
    expect(select({ days: 0, start }).send?.id).toBe("welcome");
  });
});

describe("late-added earlier step", () => {
  test("a due step earlier than an already handled one is skipped, not sent", () => {
    const result = select({ days: 40, handled: ["offer"] });
    expect(result.send).toBeNull();
    expect(result.skip.map((step) => step.id)).toEqual(["welcome", "tips"]);
  });
});

describe("validateLifecycleSteps", () => {
  const step = (id: string, afterDays: number) => ({
    id,
    afterDays,
    notificationType: "a:notify:b",
  });

  test("accepts unique ids with finite non-negative days", () => {
    expect(() => validateLifecycleSteps([step("a", 0), step("b", 2.5)])).not.toThrow();
  });

  test.each([
    ["empty id", [step(" ", 1)]],
    ["duplicate id", [step("a", 1), step("a", 2)]],
    ["an id with the announcement prefix", [step("announcement:a", 1)]],
    ["negative days", [step("a", -1)]],
    ["NaN days", [step("a", Number.NaN)]],
    ["infinite days", [step("a", Number.POSITIVE_INFINITY)]],
  ])("rejects %s", (_name, steps) => {
    expect(() => validateLifecycleSteps(steps)).toThrow(/lifecycle-mails/);
  });
});

const ANNOUNCEMENT = {
  id: "new-sub-processor",
  sendFrom: "2030-03-01",
  sendUntil: "2030-04-01",
  notificationType: "app:notify:notice",
};

describe("selectDueAnnouncements", () => {
  const due = (created: string, now: string) =>
    selectDueAnnouncements({
      announcements: [ANNOUNCEMENT],
      tenantCreatedAt: Temporal.Instant.from(created),
      now: Temporal.Instant.from(now),
    }).length;

  test.each([
    ["before the window", "2030-02-01T00:00:00Z", "2030-02-28T23:59:59Z", 0],
    ["from its first moment", "2030-02-01T00:00:00Z", "2030-03-01T00:00:00Z", 1],
    ["until the change takes effect", "2030-02-01T00:00:00Z", "2030-03-31T23:59:59Z", 1],
    ["not from then on", "2030-02-01T00:00:00Z", "2030-04-01T00:00:00Z", 0],
    ["not for a tenant that signed up later", "2030-03-01T00:00:00Z", "2030-03-02T00:00:00Z", 0],
  ])("%s", (_name, created, now, expected) => {
    expect(due(created, now)).toBe(expected);
  });
});

describe("validateLifecycleAnnouncements", () => {
  test("accepts a valid announcement", () => {
    expect(() => validateLifecycleAnnouncements([ANNOUNCEMENT])).not.toThrow();
  });

  test.each([
    ["empty id", [{ ...ANNOUNCEMENT, id: " " }]],
    ["duplicate id", [ANNOUNCEMENT, ANNOUNCEMENT]],
    ["an empty window", [{ ...ANNOUNCEMENT, sendUntil: ANNOUNCEMENT.sendFrom }]],
  ])("rejects %s", (_name, announcements) => {
    expect(() => validateLifecycleAnnouncements(announcements)).toThrow(/lifecycle-mails/);
  });
});
