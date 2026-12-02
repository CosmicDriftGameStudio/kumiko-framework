import type {
  EditStepListSection,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rendererError } from "../dev-console.ts";
import { useQuery } from "../hooks/use-query.ts";
import type { NavApi } from "./nav.tsx";
import {
  synthesizeProjectionDetailEntity,
  synthesizeProjectionDetailScreen,
} from "./projection-detail-shim.ts";

type DetailDataInput = {
  readonly screen: ProjectionDetailScreenDefinition;
  readonly nav: NavApi;
  readonly effectiveEntityId: string | undefined;
};

export function useProjectionDetailData(input: DetailDataInput) {
  const { screen, nav, effectiveEntityId } = input;
  const idParam = screen.idParam ?? "id";
  const isTabsMode = screen.layout.mode === "tabs";
  const live = screen.live === true;
  const detailQuery = useQuery<Readonly<Record<string, unknown>>>(
    screen.query,
    effectiveEntityId !== undefined ? { [idParam]: effectiveEntityId } : {},
    { live },
  );
  const record = detailQuery.data;
  // A section hidden by `visibleWhen` drops out of the tab strip and the body alike; until the
  // record is loaded nothing is evaluated (the loading banner shows instead).
  const shownSections = useMemo(
    () =>
      screen.layout.sections.filter(
        (section) =>
          section.visibleWhen === undefined ||
          (record !== null && evalFieldCondition(section.visibleWhen, { ...record })),
      ),
    [screen.layout.sections, record],
  );
  // A step list placed above the tabs belongs to no tab: it leaves the strip and the tab body.
  const aboveTabsStepLists = useMemo(
    () => shownSections.filter(isAboveTabsStepList),
    [shownSections],
  );
  const visibleSections = useMemo(
    () => shownSections.filter((section) => !isAboveTabsStepList(section)),
    [shownSections],
  );
  // Adjacent sections sharing one `id` form a single tab (several blocks under one tab label).
  const activeSections = useMemo(() => {
    // skip: only tabs mode has an active section
    if (!isTabsMode) return [];
    const tabParam = nav.searchParams["tab"];
    const activeId =
      visibleSections.find((section) => section.id === tabParam)?.id ??
      initialTabId(screen.initialTab, record, visibleSections) ??
      visibleSections[0]?.id;
    return visibleSections.filter((section) => section.id === activeId);
  }, [isTabsMode, visibleSections, nav.searchParams, screen.initialTab, record]);
  const activeSection = activeSections[0];
  const hasTabs = isTabsMode && activeSection !== undefined;
  const entity = useMemo(() => synthesizeProjectionDetailEntity(screen.layout), [screen.layout]);
  const detailScreen = useMemo(() => {
    if (activeSections.length > 0 && screen.layout.narrowTabs === false) {
      // Below `sm` there is no tab strip: every visible section renders, the ones of the
      // other tabs only on the phone. A `hideOnNarrow` section of another tab has no place at
      // all (hideOnNarrow would win over showOnNarrowOnly and show it on desktop).
      const sections = visibleSections.flatMap((section) => {
        if (activeSections.includes(section)) return [section];
        if ("hideOnNarrow" in section && section.hideOnNarrow === true) return [];
        return [{ ...section, showOnNarrowOnly: true as const }];
      });
      return synthesizeProjectionDetailScreen({
        ...screen,
        layout: { ...screen.layout, sections },
      });
    }
    const source =
      activeSections.length > 0
        ? { ...screen, layout: { ...screen.layout, sections: activeSections } }
        : { ...screen, layout: { ...screen.layout, sections: visibleSections } };
    return synthesizeProjectionDetailScreen(source);
  }, [screen, activeSections, visibleSections]);

  // A writeForm section's handler creates a new record (see EditWriteFormSection's
  // doc) — both the outer record (header/metrics/other sections) and a sibling
  // relatedList section's own independently-fetched rows must reflect it. A
  // query refetch alone only refreshes `record` below; bumping this as
  // <RenderEdit>'s refreshToken makes RelatedListSection's own useQuery
  // re-run too (it has no `live` subscription of its own). Refetch instead of
  // remount (a `key`) so unsaved input in the other writeForm sections and
  // the related lists' local state survive.
  const [reloadNonce, setReloadNonce] = useState(0);
  // A requested reload bumps the nonce once, whether or not the refetch shows a different record, and
  // the flag keeps the record-change bump below from adding a second one for the same reload.
  const reloadRequested = useRef(false);
  const [reloadTick, setReloadTick] = useState(0);
  // Resolves true when the related lists will be reloaded through the nonce, false when the refetch
  // failed and they were not.
  const reloadDetail = useCallback(async (): Promise<boolean> => {
    reloadRequested.current = true;
    try {
      await detailQuery.refetch();
    } catch (err: unknown) {
      reloadRequested.current = false;
      rendererError("kumiko-screen: refetch after write action failed", err);
      return false;
    }
    setReloadTick((tick) => tick + 1);
    return true;
  }, [detailQuery.refetch]);
  // Not only live refetches replace the record: hooks on the same query share one state, so a
  // screen mounted right after another one on the same record (an edit wizard returning here)
  // first shows that screen's answer and the fresh one after its own load. The form was seeded
  // from the first, and the related lists hold their own rows.
  const shownRecordValue = detailQuery.data ?? undefined;
  const shownRecord = useRef(shownRecordValue);
  const settledReloadTick = useRef(reloadTick);
  useEffect(() => {
    const previous = shownRecord.current;
    shownRecord.current = shownRecordValue;
    const recordChanged = previous !== shownRecordValue && previous !== undefined;
    const reloadSettled = settledReloadTick.current !== reloadTick && reloadRequested.current;
    settledReloadTick.current = reloadTick;
    // skip: neither a requested reload nor a new record, the related lists need no reload.
    if (!reloadSettled && !recordChanged) return;
    reloadRequested.current = false;
    setReloadNonce((n) => n + 1);
  }, [shownRecordValue, reloadTick]);
  return {
    activeSection,
    activeSections,
    visibleSections,
    aboveTabsStepLists,
    hasTabs,
    entity,
    detailScreen,
    detailQuery,
    reloadNonce,
    reloadDetail,
  };
}

function isAboveTabsStepList(
  section: ProjectionDetailScreenDefinition["layout"]["sections"][number],
): section is EditStepListSection {
  return "kind" in section && section.kind === "stepList" && section.placement === "above-tabs";
}

function initialTabId(
  rules: ProjectionDetailScreenDefinition["initialTab"],
  record: Readonly<Record<string, unknown>> | null,
  visibleSections: ProjectionDetailScreenDefinition["layout"]["sections"],
): string | undefined {
  if (rules === undefined || record === null) return undefined;
  return rules.find(
    (rule) =>
      evalFieldCondition(rule.when, { ...record }) &&
      visibleSections.some((section) => section.id === rule.tab),
  )?.tab;
}
