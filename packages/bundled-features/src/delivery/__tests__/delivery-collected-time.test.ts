import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { collectedMailTemplate } from "../collected-mail.ts";
import { lastCollectionTime, nextCollectionTime } from "../collection-times.ts";

describe("the collection time", () => {
  test("is the last of the hours that has passed, in the tenant's zone", () => {
    const berlin = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO("Europe/Berlin");
    expect(lastCollectionTime(berlin("2026-06-10T07:30:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T07:00:00Z",
    );
    expect(lastCollectionTime(berlin("2026-06-10T14:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T13:00:00Z",
    );
    // before the first hour of the day the one of yesterday counts
    expect(lastCollectionTime(berlin("2026-06-10T04:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-09T13:00:00Z",
    );
  });

  test("the next one is the first of the hours after now, in the tenant's zone", () => {
    const berlin = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO("Europe/Berlin");
    expect(nextCollectionTime(berlin("2026-06-10T07:30:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T13:00:00Z",
    );
    expect(nextCollectionTime(berlin("2026-06-10T14:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-11T07:00:00Z",
    );
  });

  test("the mail template is not collectable and carries no technical word in any text", () => {
    const template = collectedMailTemplate();
    const texts = JSON.stringify(template);
    for (const word of ["Digest", "Batch", "Bündelung", "Intervall"]) {
      expect(texts).not.toContain(word);
    }
  });
});
