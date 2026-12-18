import type {
  DashboardText,
  DashboardTextBlock,
  DashboardTextListItem,
  DashboardTextPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { panelPayload, type ScreenParams } from "../app/dashboard-panel-payload.ts";
import { isDashboardI18nText, resolveDashboardText } from "../app/dashboard-text.ts";
import { readQueryBlocks } from "../app/dashboard-text-query.ts";
import { useNav } from "../app/nav.tsx";
import { withOccurrenceKeys } from "../app/occurrence-keys.ts";
import { lastSegment } from "../app/qn.ts";
import { navigateTargetAllows } from "../app/screen-access.ts";
import type { Translate } from "../headless/index.ts";
import { useAppFeatures, usePrimitives, useUserRoles } from "../index.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { useDashboardQuery } from "./dashboard-queries.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneNameOf } from "./tone-colors.ts";

const textStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginTop: 20,
      padding: 16,
      gap: 12,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
    },
    planTop: { fontSize: 13, fontWeight: "600", color: colors.primary, ...font },
    planSentence: { fontSize: 17, color: colors.foreground, ...font },
    sheetBody: { padding: 16, gap: 12 },
    heading: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    muted: { fontSize: 15, color: colors.mutedForeground, ...font },
    strong: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    lead: { fontSize: 17, color: colors.foreground, ...font },
    hint: { fontSize: 13, color: colors.mutedForeground, ...font },
    code: {
      fontSize: 13,
      fontFamily: "Menlo",
      color: colors.foreground,
      backgroundColor: colors.secondary,
      borderRadius: radiusScale(colors.radius).md,
      padding: 10,
    },
    item: { flexDirection: "row", alignItems: "center", gap: 8 },
    bullet: { fontSize: 15, color: colors.mutedForeground, ...font },
    itemText: { flex: 1, fontSize: 15, color: colors.mutedForeground, ...font },
  });
});

function itemParts(item: DashboardTextListItem): {
  readonly text: DashboardText;
  readonly icon?: string;
  readonly tone?: string;
} {
  return typeof item === "string" || isDashboardI18nText(item) ? { text: item } : item;
}

function contentKeyOf(block: DashboardTextBlock): string {
  return JSON.stringify(block);
}

function LinkBlock({
  block,
  text,
  onNavigate,
}: {
  readonly block: Extract<DashboardTextBlock, { readonly kind: "link" }>;
  readonly text: string;
  /** Runs before the navigation, e.g. to close the sheet the link stands in. */
  readonly onNavigate?: () => void;
}): ReactNode {
  const { Link } = usePrimitives();
  const nav = useNav();
  const userRoles = useUserRoles();
  const appFeatures = useAppFeatures();
  if (block.roles !== undefined && !block.roles.some((role) => userRoles?.includes(role))) {
    return null;
  }
  const target = { screenId: lastSegment(block.screen) };
  if (!navigateTargetAllows({ screen: target.screenId }, appFeatures, userRoles)) return null;
  return (
    <Link
      href={nav.hrefFor(target)}
      onPress={() => {
        onNavigate?.();
        nav.navigate(target);
      }}
      testId={`dashboard-text-link-${target.screenId}`}
    >
      {text}
    </Link>
  );
}

function ListItems({
  items,
  resolve,
}: {
  readonly items: readonly DashboardTextListItem[];
  readonly resolve: (text: DashboardText) => string;
}): ReactNode {
  const styles = useThemedStyles(textStyles);
  const theme = useNativeTheme();
  return withOccurrenceKeys(items, (item) => JSON.stringify(item)).map(({ entry, key }) => {
    const { text, icon, tone } = itemParts(entry);
    const toneName = tone === undefined ? undefined : toneNameOf(tone);
    return (
      <View key={key} style={styles.item}>
        {icon === undefined ? (
          <Text style={styles.bullet}>•</Text>
        ) : (
          <ControlSymbol
            name={icon}
            size={16}
            color={
              toneName === undefined ? theme.mutedForeground : toneColors(theme, toneName).text
            }
          />
        )}
        <Text style={styles.itemText}>{resolve(text)}</Text>
      </View>
    );
  });
}

function BlockView({
  block,
  resolve,
  onNavigate,
}: {
  readonly block: DashboardTextBlock;
  readonly resolve: (text: DashboardText) => string;
  readonly onNavigate?: () => void;
}): ReactNode {
  const styles = useThemedStyles(textStyles);
  switch (block.kind) {
    case "heading":
      return <Text style={styles.heading}>{resolve(block.text)}</Text>;
    case "paragraph":
      return <Text style={styles[block.emphasis ?? "muted"]}>{resolve(block.text)}</Text>;
    case "hint":
      return <Text style={styles.hint}>{resolve(block.text)}</Text>;
    case "code":
      return <Text style={styles.code}>{block.code}</Text>;
    case "list":
      return <ListItems items={block.items} resolve={resolve} />;
    case "link":
      return (
        <LinkBlock
          block={block}
          text={resolve(block.text)}
          {...(onNavigate !== undefined && { onNavigate })}
        />
      );
  }
}

type TextPanelProps = {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly narrow: boolean;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
};

const PLAN_SENTENCE_LINES = 5;

type TextBlockOf<Kind extends DashboardTextBlock["kind"]> = Extract<
  DashboardTextBlock,
  { readonly kind: Kind }
>;
const isParagraph = (block: DashboardTextBlock): block is TextBlockOf<"paragraph"> =>
  block.kind === "paragraph";
/** A plan is a lead sentence with a longer version behind it; one paragraph alone has nothing more to open. */
const hasLongVersion = (blocks: readonly DashboardTextBlock[]): boolean =>
  blocks.filter(isParagraph).length >= 2;
const isHeading = (block: DashboardTextBlock): block is TextBlockOf<"heading"> =>
  block.kind === "heading";

/** The day's plan as one card: a tinted top line, the sentence in five lines at most; a tap opens everything in a sheet. */
function PlanCard({
  panel,
  label,
  blocks,
  resolve,
}: {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly blocks: readonly DashboardTextBlock[];
  readonly resolve: (text: DashboardText) => string;
}): ReactNode {
  const styles = useThemedStyles(textStyles);
  const [open, setOpen] = useState(false);
  const sentence = blocks.find(isParagraph);
  if (sentence === undefined) return null;
  const topLine = label ?? resolveHeadingOf(blocks, resolve);
  const sentenceText = resolve(sentence.text);
  return (
    <>
      <Pressable
        role="button"
        testID={`dashboard-panel-${panel.id}`}
        accessibilityLabel={[topLine, sentenceText].filter((part) => part !== undefined).join(". ")}
        onPress={() => setOpen(true)}
        style={styles.card}
      >
        {topLine === undefined ? null : (
          <Text testID="dashboard-plan-top" style={styles.planTop}>
            {topLine}
          </Text>
        )}
        <Text
          testID="dashboard-plan-sentence"
          numberOfLines={PLAN_SENTENCE_LINES}
          style={styles.planSentence}
        >
          {sentenceText}
        </Text>
      </Pressable>
      <NativeSheet
        visible={open}
        title={topLine ?? sentenceText}
        onClose={() => setOpen(false)}
        testID={`dashboard-panel-${panel.id}-sheet`}
      >
        <View style={styles.sheetBody}>
          {withOccurrenceKeys(blocks, contentKeyOf).map(({ entry, key }) => (
            <BlockView
              key={key}
              block={entry}
              resolve={resolve}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </View>
      </NativeSheet>
    </>
  );
}

function resolveHeadingOf(
  blocks: readonly DashboardTextBlock[],
  resolve: (text: DashboardText) => string,
): string | undefined {
  const heading = blocks.find(isHeading);
  return heading === undefined ? undefined : resolve(heading.text);
}

function TextCard({
  panel,
  label,
  blocks,
  narrow,
  translate,
}: {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly blocks: readonly DashboardTextBlock[];
  readonly narrow: boolean;
  readonly translate: Translate;
}): ReactNode {
  const styles = useThemedStyles(textStyles);
  const formats = useNativeDashboardFormats();
  const systemLook = isSystemLook(useNativeTheme());
  const resolve = (text: DashboardText): string =>
    typeof text === "string"
      ? translate(text)
      : (resolveDashboardText(text, translate, formats) ?? "");
  if (blocks.length === 0) return null;
  if (systemLook && narrow && hasLongVersion(blocks)) {
    return <PlanCard panel={panel} label={label} blocks={blocks} resolve={resolve} />;
  }
  return (
    <View testID={`dashboard-panel-${panel.id}`} style={styles.card}>
      {label === undefined ? null : <Text style={styles.heading}>{label}</Text>}
      {withOccurrenceKeys(blocks, contentKeyOf).map(({ entry, key }) => (
        <BlockView key={key} block={entry} resolve={resolve} />
      ))}
    </View>
  );
}

// The declared blocks are the fallback: they stay while the query loads, fails or answers empty, like the web.
function QueryTextPanel({
  panel,
  query,
  label,
  narrow,
  screenParams,
  translate,
}: TextPanelProps & { readonly query: string }): ReactNode {
  const { data } = useDashboardQuery<unknown>(query, panelPayload(panel, screenParams), {
    ...(panel.resultField !== undefined && { resultField: panel.resultField }),
  });
  const queriedNarrow = narrow ? readQueryBlocks(data, "narrowBlocks") : [];
  const queried = queriedNarrow.length > 0 ? queriedNarrow : readQueryBlocks(data, "blocks");
  const declared = (narrow ? panel.narrowBlocks : undefined) ?? panel.blocks ?? [];
  return (
    <TextCard
      panel={panel}
      label={label}
      blocks={queried.length > 0 ? queried : declared}
      narrow={narrow}
      translate={translate}
    />
  );
}

/** Declared blocks, or the blocks a `query` answers (`{ blocks, narrowBlocks }`) in their place. */
export function TextPanel(props: TextPanelProps): ReactNode {
  const { panel, narrow } = props;
  if (panel.query !== undefined) return <QueryTextPanel {...props} query={panel.query} />;
  const declared = (narrow ? panel.narrowBlocks : undefined) ?? panel.blocks ?? [];
  return (
    <TextCard
      panel={panel}
      label={props.label}
      blocks={declared}
      narrow={narrow}
      translate={props.translate}
    />
  );
}
