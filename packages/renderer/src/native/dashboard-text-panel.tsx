import type {
  DashboardText,
  DashboardTextBlock,
  DashboardTextListItem,
  DashboardTextPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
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
}: {
  readonly block: Extract<DashboardTextBlock, { readonly kind: "link" }>;
  readonly text: string;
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
      onPress={() => nav.navigate(target)}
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
}: {
  readonly block: DashboardTextBlock;
  readonly resolve: (text: DashboardText) => string;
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
      return <LinkBlock block={block} text={resolve(block.text)} />;
  }
}

type TextPanelProps = {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly narrow: boolean;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
};

function TextCard({
  panel,
  label,
  blocks,
  translate,
}: {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly blocks: readonly DashboardTextBlock[];
  readonly translate: Translate;
}): ReactNode {
  const styles = useThemedStyles(textStyles);
  const formats = useNativeDashboardFormats();
  const resolve = (text: DashboardText): string =>
    typeof text === "string"
      ? translate(text)
      : (resolveDashboardText(text, translate, formats) ?? "");
  if (blocks.length === 0) return null;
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
    <TextCard panel={panel} label={props.label} blocks={declared} translate={props.translate} />
  );
}
