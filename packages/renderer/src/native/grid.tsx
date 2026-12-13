import { createContext, type ReactNode, useContext } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { GridCellProps, GridProps } from "../primitives.tsx";
import { FieldBlurContext } from "./field-context.ts";
import { FieldGroupStack } from "./field-group.tsx";
import {
  asText,
  flattenChildren,
  HairlineRule,
  RuledRows,
  useIsWideLayout,
} from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

type GridLayout = { readonly columns: number; readonly flow: boolean };

const GridLayoutContext = createContext<GridLayout | undefined>(undefined);

const COLUMN_GUTTER = 12;
const STACK_GAP = Platform.OS === "android" ? 16 : 12;
const FLOW_COLUMNS = 2;
const FACTS_PHONE_COLUMNS_MAX = 2;
const LEGEND_TERM_WIDTH = 160;

const gridStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl,
      overflow: "hidden",
    },
    autoRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 12 },
    autoRowTight: { gap: 6 },
    columns: {
      flexDirection: "row",
      flexWrap: "wrap",
      marginHorizontal: -COLUMN_GUTTER / 2,
    },
    cell: { paddingHorizontal: COLUMN_GUTTER / 2 },
    legendPair: { paddingHorizontal: 16, paddingVertical: 10, gap: 2 },
    legendPairWide: { flexDirection: "row", gap: 16, alignItems: "flex-start" },
    legendTerm: { fontSize: 13, color: colors.mutedForeground, ...font },
    legendTermWide: { width: LEGEND_TERM_WIDTH },
    legendText: { fontSize: 14, color: colors.foreground, flex: 1, ...font },
  });
});

function columnCount({
  columns,
  flow,
  facts,
  wide,
}: {
  readonly columns: number;
  readonly flow: boolean;
  readonly facts: boolean;
  readonly wide: boolean;
}): number {
  if (!wide) return facts ? Math.min(columns, FACTS_PHONE_COLUMNS_MAX) : 1;
  // A system form is one column of grouped rows on the iPad too; fields side by side would tear the group apart.
  if (Platform.OS === "ios" && !facts) return 1;
  if (flow && !facts) return FLOW_COLUMNS;
  return columns;
}

function LegendRows({
  children,
  ruled,
  wide,
}: {
  readonly children: ReactNode;
  readonly ruled: boolean;
  readonly wide: boolean;
}): ReactNode {
  const styles = useThemedStyles(gridStyles);
  const items = flattenChildren(children);
  const rows: ReactNode[] = [];
  for (let index = 0; index < items.length; index += 2) {
    rows.push(
      <View key={`legend-pair-${index}`}>
        {ruled && index > 0 && <HairlineRule />}
        <View style={[styles.legendPair, wide && styles.legendPairWide]}>
          <View style={wide ? styles.legendTermWide : undefined}>
            {asText(items[index], styles.legendTerm)}
          </View>
          {asText(items[index + 1], styles.legendText)}
        </View>
      </View>,
    );
  }
  return <>{rows}</>;
}

export function NativeGrid({
  columns,
  children,
  testId,
  maxRows,
  flow = false,
  list = false,
  ariaLabelledBy,
  tight = false,
  facts = false,
  legend = false,
  ruled = false,
}: GridProps): ReactNode {
  const styles = useThemedStyles(gridStyles);
  const wide = useIsWideLayout();
  const groupProps =
    ariaLabelledBy === undefined
      ? {}
      : ({ role: "group", "aria-labelledby": ariaLabelledBy } as const);
  const gap =
    maxRows !== undefined && columns !== "auto" ? <ReportGap name="Grid maxRows" /> : null;

  let body: ReactNode;
  if (legend) {
    body = (
      <View style={styles.card}>
        <LegendRows ruled={ruled} wide={wide}>
          {children}
        </LegendRows>
      </View>
    );
  } else if (list && Platform.OS === "android") {
    // Outlined fields float their label above their own top edge and carry a note below: a clipped card with
    // hairlines would cut the label and let the note run into the next field.
    body = <FieldGroupStack gap={STACK_GAP}>{children}</FieldGroupStack>;
  } else if (list) {
    body = (
      <View style={styles.card}>
        <RuledRows>{children}</RuledRows>
      </View>
    );
  } else if (columns === "auto") {
    body = <View style={[styles.autoRow, tight && styles.autoRowTight]}>{children}</View>;
  } else {
    const count = columnCount({ columns, flow, facts, wide });
    if (count <= 1) {
      body = <FieldGroupStack gap={STACK_GAP}>{children}</FieldGroupStack>;
    } else {
      body = (
        <GridLayoutContext value={{ columns: count, flow }}>
          <View style={styles.columns}>{children}</View>
        </GridLayoutContext>
      );
    }
  }

  return (
    <View testID={testId} {...groupProps}>
      {gap}
      {body}
    </View>
  );
}

function cellWidthFraction(
  layout: GridLayout,
  { span, width }: Pick<GridCellProps, "span" | "width">,
): number {
  if (layout.flow) return width === "full" ? 1 : 1 / layout.columns;
  const clamped = Math.min(Math.max(span ?? 1, 1), layout.columns);
  return clamped / layout.columns;
}

export function NativeGridCell({
  span,
  width,
  hideOnNarrow,
  onFieldBlur,
  children,
}: GridCellProps): ReactNode {
  const styles = useThemedStyles(gridStyles);
  const wide = useIsWideLayout();
  const layout = useContext(GridLayoutContext);
  if (hideOnNarrow === true && !wide) return null;
  if (layout === undefined) {
    return (
      <View>
        <FieldBlurContext value={onFieldBlur}>{children}</FieldBlurContext>
      </View>
    );
  }
  return (
    <View style={[styles.cell, { width: `${cellWidthFraction(layout, { span, width }) * 100}%` }]}>
      <FieldBlurContext value={onFieldBlur}>{children}</FieldBlurContext>
    </View>
  );
}
