import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isAbsenceActive } from "../absence.ts";
import { newestPerPerson } from "../absence-substitutes.ts";

const absence = { startsOn: "2027-03-10", endsOn: "2027-03-14", cancelledAt: null };
const day = (iso: string) => Temporal.PlainDate.from(iso);

describe("isAbsenceActive", () => {
  test("is active on the first and the last day", () => {
    expect(isAbsenceActive(absence, day("2027-03-10"))).toBe(true);
    expect(isAbsenceActive(absence, day("2027-03-14"))).toBe(true);
  });

  test("is not active the day before or the day after", () => {
    expect(isAbsenceActive(absence, day("2027-03-09"))).toBe(false);
    expect(isAbsenceActive(absence, day("2027-03-15"))).toBe(false);
  });

  test("a cancelled absence is never active", () => {
    const cancelled = { ...absence, cancelledAt: Temporal.Instant.from("2027-03-11T08:00:00Z") };
    expect(isAbsenceActive(cancelled, day("2027-03-12"))).toBe(false);
  });
});

describe("newestPerPerson", () => {
  const at = (iso: string) => Temporal.Instant.from(iso);

  test("two running absences of one person leave only the newest, so only one substitute is served", () => {
    const older = {
      userId: "anna",
      substituteUserId: "ben",
      insertedAt: at("2027-03-01T08:00:00Z"),
    };
    const newer = {
      userId: "anna",
      substituteUserId: "carla",
      insertedAt: at("2027-03-01T09:00:00Z"),
    };
    expect(newestPerPerson([newer, older])).toEqual([newer]);
    expect(newestPerPerson([older, newer])).toEqual([newer]);
  });

  test("absences of different people are all kept", () => {
    const anna = { userId: "anna", insertedAt: at("2027-03-01T08:00:00Z") };
    const dora = { userId: "dora", insertedAt: at("2027-03-01T07:00:00Z") };
    expect(newestPerPerson([anna, dora])).toHaveLength(2);
  });
});
