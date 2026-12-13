import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { EditSectionViewModel } from "../headless/index.ts";
import { usePrimitives } from "../primitives.tsx";
import { GroupFootnote, GroupTitle } from "./projection-detail-parts.tsx";
import { detailStyles } from "./row-detail.tsx";
import { useThemedStyles } from "./theme.tsx";

export type StepListSectionModel = Extract<EditSectionViewModel, { readonly kind: "stepList" }>;

const styles = StyleSheet.create({ plot: { padding: 16 } });

/** A chart fed from the record: heading, the plot as one card, its sentence under it. */
export function DetailChartSection({
  section,
}: {
  readonly section: Extract<EditSectionViewModel, { readonly kind: "chart" }>;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const { Chart } = usePrimitives();
  if (Chart === undefined) return null;
  return (
    <View testID="chart-section">
      <GroupTitle title={section.title} />
      <View style={[base.group, styles.plot]}>
        <Chart spec={section.chart} data={section.data} label={section.title} testId="chart" />
      </View>
      <GroupFootnote text={section.subtitle} />
    </View>
  );
}

/** A step list fed from the record; without entries the whole section is gone, as on the web. */
export function DetailStepListSection({
  section,
}: {
  readonly section: StepListSectionModel;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const { StepList } = usePrimitives();
  if (section.items.length === 0) return null;
  return (
    <View testID="step-list-section">
      <GroupTitle title={section.title} />
      <View style={base.group}>
        <StepList
          items={section.items.map((item, index) => ({ id: String(index), ...item }))}
          testId="step-list"
        />
      </View>
      <GroupFootnote text={section.subtitle} />
    </View>
  );
}
