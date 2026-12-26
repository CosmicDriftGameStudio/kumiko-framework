import { type ReactNode, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  nativeHintValueOf,
  useExtensionSectionHint,
  useExtensionSectionName,
  useExtensionSectionOrFallback,
} from "../app/extension-sections.tsx";
import { type EditSectionViewModel, EMPTY_VALUE_PLACEHOLDER } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { BareSection, CardContent, DetailSectionCard } from "./detail-section-card.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import type { NativeDetailModel } from "./projection-detail-model.tsx";
import { NativeGroup, NativeValueCell } from "./system-cells.tsx";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MASKED_VALUE = "••••••••";

// display: none, not unmounting: only a mounted section can report that it has content again.
const hiddenStyle = StyleSheet.create({ hidden: { display: "none" } }).hidden;

const valueStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    value: {
      fontSize: 16,
      paddingBottom: 4,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

type ExtensionSection = Extract<EditSectionViewModel, { readonly kind: "extension" }>;

function fieldValueOf(
  shown: NonNullable<ReturnType<typeof nativeHintValueOf>>,
  record: Readonly<Record<string, unknown>>,
): string | undefined {
  const raw = shown.field === undefined ? undefined : record[shown.field];
  return typeof raw === "string" && raw !== "" ? raw : undefined;
}

function HintValueRow({
  title,
  hint,
  shown,
  record,
}: {
  readonly title: string;
  readonly hint: string;
  readonly shown: NonNullable<ReturnType<typeof nativeHintValueOf>>;
  readonly record: Readonly<Record<string, unknown>>;
}): ReactNode {
  const t = useTranslation();
  const value =
    fieldValueOf(shown, record) ?? (shown.masked ? MASKED_VALUE : EMPTY_VALUE_PLACEHOLDER);
  return (
    <NativeGroup footer={t(hint)}>
      <NativeValueCell
        testID={`projection-detail-extension-${title}`}
        label={title}
        value={value}
      />
    </NativeGroup>
  );
}

function ExtensionSectionFrame({
  section,
  model,
  hiding,
  children,
}: {
  readonly section: ExtensionSection;
  readonly model: NativeDetailModel;
  readonly hiding: typeof hiddenStyle | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (section.title === "" || section.titleOnNarrow === false) {
    return (
      <View style={hiding}>
        <BareSection>{children}</BareSection>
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
        <CardContent>{children}</CardContent>
      </DetailSectionCard>
    </View>
  );
}

function isHiddenInNativeApp({ component }: ExtensionSection): boolean {
  const { native } = component;
  return typeof native === "object" && native !== null && "hideInNativeApp" in native;
}

// A section with actions or a description needs its card; only a bare titled one can be a plain row.
function hintValueOf(
  section: ExtensionSection,
  hint: string | undefined,
): ReturnType<typeof nativeHintValueOf> {
  const plain = (section.actions ?? []).length === 0 && (section.description ?? "") === "";
  return hint !== undefined && section.title !== "" && plain
    ? nativeHintValueOf(section.component)
    : undefined;
}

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
  const styles = useThemedStyles(valueStyles);
  const system = isSystemLook(useNativeTheme());
  const name = useExtensionSectionName(section.component);
  const Component = useExtensionSectionOrFallback(name);
  const hint = useExtensionSectionHint(name, section.component);
  const recordId = record["id"];
  const { reload } = model;
  if (isHiddenInNativeApp(section)) return null;
  if (Component === undefined) return <ReportGap name="ProjectionDetail extension" />;
  // A note for the web is a value row in Settings' style: the title left, the value right, the note as the group's footnote.
  const shown = hintValueOf(section, hint);
  if (system && hint !== undefined && shown !== undefined) {
    return <HintValueRow title={section.title} hint={hint} shown={shown} record={record} />;
  }
  const value = shown === undefined ? undefined : fieldValueOf(shown, record);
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
  return (
    <ExtensionSectionFrame section={section} model={model} hiding={empty ? hiddenStyle : undefined}>
      {value === undefined ? null : <Text style={styles.value}>{value}</Text>}
      {mounted}
    </ExtensionSectionFrame>
  );
}
