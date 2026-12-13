import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { DataTableRangeBound, DataTableRangeFacet } from "../data-table-aggregate-types.ts";
import type { DataTableDateRangeFacet } from "../data-table-facet-types.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableFacet, DataTableProps } from "../primitives.tsx";
import { NativeField } from "./field.tsx";
import { FIELD_FONT_SIZE, fieldCardShape } from "./field-box-styles.ts";
import { FieldBlurContext } from "./field-context.ts";
import { FieldGroupStack } from "./field-group.tsx";
import { NativeInput } from "./input.tsx";
import { ROW_CONTENT_INSET, RuledRows } from "./layout-helpers.tsx";
import {
  canResetFilters,
  dateRangesOf,
  filterChoicesOf,
  filterHeadingOf,
  numberOfBound,
  numberRangesOf,
  optionFacetsOf,
  optionsWithSelected,
  searchesOnServer,
} from "./list-controls-model.ts";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { iosSectionHeading } from "./section-heading.ts";
import { NativeSheet } from "./sheet.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const FIELD_STACK_GAP = Platform.OS === "android" ? 16 : 12;

const filterSheetStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    group: { gap: 6 },
    groupTitle: {
      paddingHorizontal: 16,
      paddingVertical: 6,
      ...(Platform.OS === "ios"
        ? iosSectionHeading(colors)
        : { fontSize: 13, color: colors.mutedForeground }),
      ...font,
    },
    card: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl,
      overflow: "hidden",
      ...cardEdgeStyle(colors),
      // The typed ranges of the same sheet stand in the form's field card; the choices take its shape.
      ...(Platform.OS === "ios" && fieldCardShape(colors)),
    },
    option: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: ROW_CONTENT_INSET,
      backgroundColor: colors.card,
    },
    optionTexts: { flex: 1, paddingVertical: 8 },
    optionDim: { opacity: 0.5 },
    optionLabel: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    optionDestructive: { color: colors.destructive },
    optionSubtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    resetLabel: { fontSize: FIELD_FONT_SIZE, color: colors.primary, ...font },
  });
});

/** A headed group of the sheet: the title stands above, outside the card. */
export function SheetGroup({
  title,
  children,
}: {
  readonly title?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(filterSheetStyles);
  return (
    <View style={styles.group}>
      {title === undefined ? null : (
        <Text role="heading" style={styles.groupTitle}>
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}

/** Rows in one card with a hairline between them, like a grouped list of the system. */
export function RowCard({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(filterSheetStyles);
  return (
    <View style={styles.card}>
      <RuledRows>{children}</RuledRows>
    </View>
  );
}

export function OptionRow({
  label,
  checked,
  onPress,
  testId,
  subtitle,
  disabled = false,
  destructive = false,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onPress: () => void;
  readonly testId: string;
  readonly subtitle?: string | undefined;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
}): ReactNode {
  const styles = useThemedStyles(filterSheetStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      testID={testId}
      onPress={onPress}
      style={[styles.option, disabled ? styles.optionDim : undefined]}
    >
      <View style={styles.optionTexts}>
        <Text style={[styles.optionLabel, destructive ? styles.optionDestructive : undefined]}>
          {label}
        </Text>
        {subtitle === undefined ? null : <Text style={styles.optionSubtitle}>{subtitle}</Text>}
      </View>
      {checked ? <ControlSymbol name="check" size={18} color={theme.primary} /> : null}
    </Pressable>
  );
}

function OptionFacetGroup({
  facet,
  props,
}: {
  readonly facet: DataTableFacet;
  readonly props: DataTableProps;
}): ReactNode {
  const choices = filterChoicesOf(facet, props.filterValues?.[facet.field] ?? []);
  return (
    <SheetGroup title={filterHeadingOf(facet)}>
      <RowCard>
        {choices.map((choice) => (
          <OptionRow
            key={choice.id}
            label={choice.label}
            checked={choice.checked}
            testId={`list-filter-option-${facet.field}-${choice.id}`}
            onPress={() => props.onFilterChange?.(facet.field, choice.nextValues)}
          />
        ))}
      </RowCard>
    </SheetGroup>
  );
}

function SearchFacetGroup({
  facet,
  props,
  onSearchChange,
}: {
  readonly facet: DataTableFacet;
  readonly props: DataTableProps;
  readonly onSearchChange: (query: string) => void;
}): ReactNode {
  const selected = props.filterValues?.[facet.field] ?? [];
  // A search result replaces the options, so the names of chosen values are remembered while the sheet is open.
  const knownLabels = useRef(new Map<string, string>());
  for (const option of facet.options) knownLabels.current.set(option.value, option.label);
  const id = `list-filter-${facet.field}`;
  return (
    <FieldGroupStack gap={FIELD_STACK_GAP}>
      <NativeField id={id} label={facet.label} testId={`list-filter-search-${facet.field}`}>
        <NativeInput
          kind="combobox"
          multiple
          id={id}
          name={id}
          value={selected}
          options={optionsWithSelected(facet.options, selected, knownLabels.current)}
          onChange={(values) => props.onFilterChange?.(facet.field, values)}
          onSearchChange={onSearchChange}
          loading={facet.searching === true}
        />
      </NativeField>
    </FieldGroupStack>
  );
}

function DateRangeGroup({
  facet,
  onChange,
}: {
  readonly facet: DataTableDateRangeFacet;
  readonly onChange: (field: string, bound: "from" | "to", value: string) => void;
}): ReactNode {
  const t = useTranslation();
  const base = `list-filter-daterange-${facet.field}`;
  return (
    <SheetGroup title={facet.label}>
      <FieldGroupStack gap={FIELD_STACK_GAP}>
        <NativeField id={`${base}-from`} label={t("kumiko.list.range.min")}>
          <NativeInput
            kind="date"
            id={`${base}-from`}
            name={`${base}-from`}
            value={facet.from}
            {...(facet.to !== "" && { max: facet.to })}
            onChange={(value) => onChange(facet.field, "from", value ?? "")}
          />
        </NativeField>
        <NativeField id={`${base}-to`} label={t("kumiko.list.range.max")}>
          <NativeInput
            kind="date"
            id={`${base}-to`}
            name={`${base}-to`}
            value={facet.to}
            {...(facet.from !== "" && { min: facet.from })}
            onChange={(value) => onChange(facet.field, "to", value ?? "")}
          />
        </NativeField>
      </FieldGroupStack>
    </SheetGroup>
  );
}

// A keystroke must not refetch the list: like the web, a bound commits when the field loses focus.
// The sheet can also close under a focused field, so what is still typed is committed on unmount.
function RangeBoundField({
  facet,
  bound,
  label,
  resetCount,
  onCommit,
}: {
  readonly facet: DataTableRangeFacet;
  readonly bound: DataTableRangeBound;
  readonly label: string;
  readonly resetCount: number;
  readonly onCommit: (field: string, bound: DataTableRangeBound, value: string) => void;
}): ReactNode {
  const committed = facet[bound];
  const [draft, setDraft] = useState<number | "">(numberOfBound(committed));
  const [seen, setSeen] = useState(committed);
  if (seen !== committed) {
    setSeen(committed);
    setDraft(numberOfBound(committed));
  }
  // The reset row does not blur the field, so a bound still being typed has to be dropped here.
  const [seenReset, setSeenReset] = useState(resetCount);
  if (seenReset !== resetCount) {
    setSeenReset(resetCount);
    setDraft("");
  }
  const commit = (): void => {
    const text = draft === "" ? "" : String(draft);
    if (text !== committed) onCommit(facet.field, bound, text);
  };
  const latestCommit = useRef(commit);
  latestCommit.current = commit;
  useEffect(() => () => latestCommit.current(), []);
  const id = `list-filter-range-${facet.field}-${bound}`;
  return (
    <FieldBlurContext value={commit}>
      <NativeField id={id} label={label}>
        <NativeInput
          kind="number"
          id={id}
          name={id}
          testId={id}
          value={draft}
          step="any"
          {...(facet.unit !== undefined && { unit: facet.unit })}
          onChange={(value) => setDraft(value ?? "")}
        />
      </NativeField>
    </FieldBlurContext>
  );
}

function NumberRangeGroup({
  facet,
  resetCount,
  onCommit,
}: {
  readonly facet: DataTableRangeFacet;
  readonly resetCount: number;
  readonly onCommit: (field: string, bound: DataTableRangeBound, value: string) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <SheetGroup title={facet.label}>
      <FieldGroupStack gap={FIELD_STACK_GAP}>
        <RangeBoundField
          facet={facet}
          bound="min"
          label={t("kumiko.list.range.min")}
          resetCount={resetCount}
          onCommit={onCommit}
        />
        <RangeBoundField
          facet={facet}
          bound="max"
          label={t("kumiko.list.range.max")}
          resetCount={resetCount}
          onCommit={onCommit}
        />
      </FieldGroupStack>
    </SheetGroup>
  );
}

function ResetRow({ onReset }: { readonly onReset: () => void }): ReactNode {
  const styles = useThemedStyles(filterSheetStyles);
  const t = useTranslation();
  return (
    <Pressable role="button" testID="list-filter-reset" onPress={onReset} style={styles.option}>
      <Text style={[styles.optionLabel, styles.resetLabel]}>{t("kumiko.list.filter.reset")}</Text>
    </Pressable>
  );
}

/** Every filter of the list in one sheet; a change reaches the list behind it at once, there is no apply button. */
export function FilterSheet({
  props,
  onClose,
}: {
  readonly props: DataTableProps;
  readonly onClose: () => void;
}): ReactNode {
  const t = useTranslation();
  const { onDateRangeChange, onRangeChange, onFilterReset } = props;
  const [resetCount, setResetCount] = useState(0);
  return (
    <NativeSheet
      visible
      title={t("kumiko.list.filter")}
      onClose={onClose}
      testID="list-filter-sheet"
    >
      {optionFacetsOf(props).map((facet) =>
        searchesOnServer(facet) && facet.onSearchChange !== undefined ? (
          <SearchFacetGroup
            key={facet.field}
            facet={facet}
            props={props}
            onSearchChange={facet.onSearchChange}
          />
        ) : (
          <OptionFacetGroup key={facet.field} facet={facet} props={props} />
        ),
      )}
      {onDateRangeChange === undefined
        ? null
        : dateRangesOf(props).map((facet) => (
            <DateRangeGroup key={facet.field} facet={facet} onChange={onDateRangeChange} />
          ))}
      {onRangeChange === undefined
        ? null
        : numberRangesOf(props).map((facet) => (
            <NumberRangeGroup
              key={facet.field}
              facet={facet}
              resetCount={resetCount}
              onCommit={onRangeChange}
            />
          ))}
      {onFilterReset !== undefined && canResetFilters(props) ? (
        <RowCard>
          <ResetRow
            onReset={() => {
              setResetCount((count) => count + 1);
              onFilterReset();
            }}
          />
        </RowCard>
      ) : null}
    </NativeSheet>
  );
}
