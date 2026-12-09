import { cardColumnRoles } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { type ReactNode, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import type { FeatureSchema } from "../app/feature-schema.ts";
import type { NavTarget } from "../app/nav.tsx";
import { findEditScreenForEntity } from "../app/screen-lookup.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { hasDetailScreen } from "../index.ts";
import { columnFieldOf, type HomeListTarget } from "./home-lists.ts";
import { Group, Row } from "./home-parts.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const SEARCH_PAUSE_MS = 300;
const HITS_PER_LIST = 5;

type HitRow = Readonly<Record<string, unknown>>;

export type SearchHits = { readonly target: HomeListTarget; readonly rows: readonly HitRow[] };

type Settled = { readonly forText: string; readonly hits: readonly SearchHits[] };

const NOTHING_SEARCHED: Settled = { forText: "", hits: [] };

/** After a pause in typing, asks every searchable list for its first hits; lists that fail or hold none are left out. */
export function useCrossListSearch(
  targets: readonly HomeListTarget[],
  text: string,
): { readonly pending: boolean; readonly hits: readonly SearchHits[] } {
  const dispatcher = useOptionalDispatcher();
  const wanted = text.trim();
  const [settled, setSettled] = useState<Settled>(NOTHING_SEARCHED);
  useEffect(() => {
    if (wanted === "") {
      setSettled(NOTHING_SEARCHED);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const searchable = targets.filter((target) => target.searchable);
      void Promise.all(
        searchable.map((target) =>
          dispatcher
            ?.query<{ readonly rows?: readonly HitRow[] }>(
              target.query,
              { ...target.basePayload, search: wanted, limit: HITS_PER_LIST },
              { signal: controller.signal },
            )
            .then((result) => (result.isSuccess ? (result.data?.rows ?? []) : []))
            // A failing list must not keep the search pending forever.
            .catch(() => []),
        ),
      ).then((answers) => {
        // skip: unmounted or superseded while the queries were in flight
        if (controller.signal.aborted) return;
        setSettled({
          forText: wanted,
          hits: searchable.flatMap((target, index) => {
            const rows = answers[index] ?? [];
            return rows.length === 0 ? [] : [{ target, rows }];
          }),
        });
      });
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [dispatcher, targets, wanted]);
  return { pending: wanted !== "" && settled.forText !== wanted, hits: settled.hits };
}

function textOf(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() === "" ? undefined : value;
  return typeof value === "number" ? String(value) : undefined;
}

/** The list's declared title column first, then the columns that hold text; a hit shows the first two. */
function hitTexts(target: HomeListTarget, row: HitRow): readonly string[] {
  const titleField = cardColumnRoles(target.columns.map(columnRoleOf)).title?.field;
  const fields = target.columns.map(columnFieldOf);
  const ordered =
    titleField === undefined ? fields : [titleField, ...fields.filter((f) => f !== titleField)];
  return ordered
    .map((field) => textOf(row[field]))
    .filter((value) => value !== undefined)
    .slice(0, 2);
}

type RoleColumn = Parameters<typeof cardColumnRoles>[0][number];

function columnRoleOf(column: ListColumnSpec): RoleColumn {
  return typeof column === "string" ? { field: column } : column;
}

type HitGroup = {
  readonly title: string;
  readonly entries: readonly SearchHits[];
};

/** Lists that carry the same menu label are one section: two headings of one name read as a mistake. */
function groupByLabel(hits: readonly SearchHits[]): readonly HitGroup[] {
  const groups = new Map<string, SearchHits[]>();
  for (const hit of hits) {
    const title = hit.target.entry.label;
    groups.set(title, [...(groups.get(title) ?? []), hit]);
  }
  return [...groups].map(([title, entries]) => ({ title, entries }));
}

/** Where a hit opens, as a tap on the row in its list does: the detail page, else the edit screen. */
function hitTargetOf(
  features: readonly FeatureSchema[],
  target: HomeListTarget,
  row: HitRow,
): NavTarget | undefined {
  const id = textOf(row["id"]);
  if (id === undefined || target.entityName === undefined) return undefined;
  if (hasDetailScreen(features, target.entityName)) return { entity: target.entityName, id };
  const editScreen = findEditScreenForEntity(features, target.entityName);
  return editScreen === undefined ? undefined : { screenId: editScreen.id, entityId: id };
}

const searchStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    empty: {
      textAlign: "center",
      padding: 32,
      fontSize: 17,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

export function SearchResults({
  hits,
  features,
  onOpen,
}: {
  readonly hits: readonly SearchHits[];
  readonly features: readonly FeatureSchema[];
  readonly onOpen: (target: NavTarget) => void;
}): ReactNode {
  const open = (target: HomeListTarget, row: HitRow): void => {
    const destination = hitTargetOf(features, target, row);
    if (destination !== undefined) onOpen(destination);
  };
  return groupByLabel(hits).map(({ title: groupTitle, entries }) => (
    <Group key={groupTitle} title={groupTitle}>
      {entries.flatMap(({ target, rows }, entryIndex) =>
        rows.map((row, index) => {
          const [title, detail] = hitTexts(target, row);
          const id = textOf(row["id"]) ?? String(index);
          return (
            <Row
              key={`${target.entry.qualifiedName}-${id}`}
              testID={`search-hit-${target.entry.qualifiedName}-${id}`}
              label={detail === undefined ? (title ?? id) : `${title ?? id} · ${detail}`}
              singleLine
              ruled={entryIndex > 0 || index > 0}
              onPress={() => open(target, row)}
            />
          );
        }),
      )}
    </Group>
  ));
}

export function SearchEmpty({ label }: { readonly label: string }): ReactNode {
  const styles = useThemedStyles(searchStyles);
  return (
    <Text testID="home-search-empty" style={styles.empty}>
      {label}
    </Text>
  );
}
