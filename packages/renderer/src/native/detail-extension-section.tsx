import { type ReactNode, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  useExtensionSectionHint,
  useExtensionSectionName,
  useExtensionSectionOrFallback,
} from "../app/extension-sections.tsx";
import type { EditSectionViewModel } from "../headless/index.ts";
import { BareSection, CardContent, DetailSectionCard } from "./detail-section-card.tsx";
import { ReportGap } from "./placeholders.tsx";
import type { NativeDetailModel } from "./projection-detail-model.tsx";

// display: none, not unmounting: only a mounted section can report that it has content again.
const hiddenStyle = StyleSheet.create({ hidden: { display: "none" } }).hidden;

type ExtensionSection = Extract<EditSectionViewModel, { readonly kind: "extension" }>;

/** An extension section of the detail page: the app's native component in a card, hidden whole (title included) when it reports itself empty. */
export function DetailExtensionSection({
  section,
  model,
  record,
}: {
  readonly section: ExtensionSection;
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
}): ReactNode {
  const [empty, setEmpty] = useState(false);
  const name = useExtensionSectionName(section.component);
  const Component = useExtensionSectionOrFallback(name);
  const hint = useExtensionSectionHint(name, section.component);
  const recordId = record["id"];
  const { reload } = model;
  if (Component === undefined) return <ReportGap name="ProjectionDetail extension" />;
  const mounted = (
    <Component
      entityName={section.entityName ?? model.entityName}
      entityId={model.entityId ?? (typeof recordId === "string" ? recordId : null)}
      initialValues={record}
      reloadHost={() => {
        void reload();
      }}
      reportEmpty={setEmpty}
      hint={hint}
    />
  );
  const hiding = empty ? hiddenStyle : undefined;
  if (section.title === "" || section.titleOnNarrow === false) {
    return (
      <View style={hiding}>
        <BareSection>{mounted}</BareSection>
      </View>
    );
  }
  const built =
    section.actions === undefined || section.actions.length === 0
      ? undefined
      : model.buildSectionActions(section.actions);
  return (
    <View style={hiding}>
      <DetailSectionCard
        title={section.title}
        description={section.description}
        actions={built}
        testId={`projection-detail-extension-${section.title}`}
      >
        <CardContent>{mounted}</CardContent>
      </DetailSectionCard>
    </View>
  );
}
