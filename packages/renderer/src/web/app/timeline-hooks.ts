import type { TimelineLane, TimelineScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import { useCallback, useMemo, useState } from "react";
import type { Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import { useQuery, useRecordActions } from "../../index.ts";

const NO_ROW: Readonly<Record<string, unknown>> = {};
const NO_RECORD_ID = "";

export function useLaneVisibility(lanes: readonly TimelineLane[]): {
  readonly hiddenLaneIds: ReadonlySet<string>;
  readonly toggleLane: (laneId: string) => void;
  readonly showOnlyLane: (laneId: string) => void;
  readonly showAllLanes: () => void;
} {
  const [chosenHiddenLaneIds, setHiddenLaneIds] = useState<ReadonlySet<string>>(new Set());
  // After a view switch every lane left in view may be one the user hid: show them all then.
  const hiddenLaneIds = useMemo<ReadonlySet<string>>(
    () =>
      lanes.every((lane) => chosenHiddenLaneIds.has(lane.id)) ? new Set() : chosenHiddenLaneIds,
    [lanes, chosenHiddenLaneIds],
  );
  const toggleLane = useCallback(
    (laneId: string) => {
      setHiddenLaneIds((current) => {
        const next = new Set(current);
        if (!next.delete(laneId)) next.add(laneId);
        return lanes.every((lane) => next.has(lane.id)) ? new Set() : next;
      });
    },
    [lanes],
  );
  const showOnlyLane = useCallback(
    (laneId: string) =>
      setHiddenLaneIds(new Set(lanes.filter((lane) => lane.id !== laneId).map((lane) => lane.id))),
    [lanes],
  );
  const showAllLanes = useCallback(() => setHiddenLaneIds(new Set()), []);
  return { hiddenLaneIds, toggleLane, showOnlyLane, showAllLanes };
}

/** The screen's `actions` built against the `actionsRecordQuery` row; locked while that row loads, except plain navigates. */
export function useTimelineHeaderActions(
  screen: TimelineScreenDefinition,
  windowPayload: Readonly<Record<string, unknown>>,
  translate: Translate,
): ReturnType<typeof useRecordActions> {
  const actionsQuery = screen.actionsRecordQuery;
  const actionsRow = useQuery<unknown>(actionsQuery ?? "", windowPayload, {
    enabled: actionsQuery !== undefined && screen.actions !== undefined,
    live: true,
    batch: true,
  });
  // While the answer for a new window or filter is pending, useQuery still returns the previous
  // key's row, so any wait locks the buttons, not only the wait for a first row. An error for the
  // current key leaves the row empty and the buttons usable.
  const actionsRowLoading = actionsQuery !== undefined && actionsRow.loading;
  const builtActions = useRecordActions({
    actions: screen.actions,
    record: isRecord(actionsRow.data) ? actionsRow.data : NO_ROW,
    recordId: NO_RECORD_ID,
    translate,
    onWriteSuccess: actionsRow.refetch,
  });
  // Only a plain navigate reads nothing from the row; every other action may, so it waits for it.
  const usableWhileLoading = useMemo(
    () =>
      new Set(
        (screen.actions ?? [])
          .filter(
            (action) =>
              action.kind === "navigate" &&
              action.params === undefined &&
              action.entityId === undefined &&
              action.visible === undefined &&
              action.disabled === undefined &&
              typeof action.label === "string",
          )
          .map((action) => action.id),
      ),
    [screen.actions],
  );
  return useMemo(
    () =>
      actionsRowLoading
        ? builtActions?.map((action) =>
            usableWhileLoading.has(action.id) ? action : { ...action, disabled: true as const },
          )
        : builtActions,
    [builtActions, actionsRowLoading, usableWhileLoading],
  );
}
