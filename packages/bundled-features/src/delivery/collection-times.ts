import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

// The interval of the "collected-mail" cron job, which must stay a literal there.
export const COLLECTION_TICK_MS = 15 * 60 * 1000;

// Every collection time of today and the neighbouring day, in the zone of `now`, earliest first.
function collectionTimesAround(
  now: Temporal.ZonedDateTime,
  hours: readonly number[],
  neighbour: "yesterday" | "tomorrow",
): readonly Temporal.ZonedDateTime[] {
  return [now, now.add({ days: neighbour === "yesterday" ? -1 : 1 })]
    .flatMap((day) =>
      hours.map((hour) =>
        day.with({ hour, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 }),
      ),
    )
    .sort(Temporal.ZonedDateTime.compare);
}

function instantOfCollection(moment: Temporal.ZonedDateTime | undefined): Temporal.Instant {
  if (moment === undefined) {
    throw new InternalError({ message: "collected mail: no collection hour configured" });
  }
  return moment.toInstant();
}

// The last collection time that has already passed, in the tenant's zone.
export function lastCollectionTime(
  now: Temporal.ZonedDateTime,
  hours: readonly number[],
): Temporal.Instant {
  return instantOfCollection(
    collectionTimesAround(now, hours, "yesterday").findLast(
      (moment) => Temporal.ZonedDateTime.compare(moment, now) <= 0,
    ),
  );
}

// The next collection time after `now`, in the same zone; the settings screens show it.
export function nextCollectionTime(
  now: Temporal.ZonedDateTime,
  hours: readonly number[],
): Temporal.Instant {
  return instantOfCollection(
    collectionTimesAround(now, hours, "tomorrow").find(
      (moment) => Temporal.ZonedDateTime.compare(moment, now) > 0,
    ),
  );
}
