import { type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { WorkspaceSchema } from "../app/feature-schema.ts";
import { useNav } from "../app/nav.tsx";
import { workspaceLabel } from "../app/workspace-access.ts";
import type { NavNode } from "../headless/index.ts";
import { lastSegment, useTranslation } from "../index.ts";
import { searchHintOf } from "./header-bridge.ts";
import { type HomeEntry, type HomeGroup, homeGroupsOf } from "./home-groups.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { GapCollectorProvider } from "./placeholders.tsx";
import { ScreenHeaderContext } from "./screen-header.ts";
import { HOME_SCREEN_ID, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const TILE_SIZE = 32;

const homeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    heading: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.mutedForeground,
      paddingHorizontal: 32,
      paddingTop: 24,
      paddingBottom: 6,
      ...font,
    },
    group: {
      marginHorizontal: 16,
      marginTop: 20,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      overflow: "hidden",
    },
    groupAfterHeading: { marginTop: 0 },
    row: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    rowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    rowSelected: { backgroundColor: colors.secondary },
    tile: {
      width: TILE_SIZE,
      height: TILE_SIZE,
      borderRadius: 8,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    label: { flex: 1, fontSize: 17, color: colors.foreground, ...font },
    labelSelected: { fontWeight: "600" },
    bottom: { height: 32 },
  });
});

function Row({
  label,
  icon,
  testID,
  selected,
  ruled,
  onPress,
  chevron = true,
}: {
  readonly label: string;
  readonly icon?: string | undefined;
  readonly testID: string;
  readonly selected?: boolean;
  readonly ruled: boolean;
  readonly onPress: () => void;
  readonly chevron?: boolean;
}): ReactNode {
  const styles = useThemedStyles(homeStyles);
  const { Symbol: SymbolControl } = useSystemControls();
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID={testID}
      accessibilityState={{ selected: selected === true }}
      style={[styles.row, ruled && styles.rowRule, selected === true && styles.rowSelected]}
      onPress={onPress}
    >
      {icon === undefined || SymbolControl === undefined ? null : (
        <View style={styles.tile}>
          <ControlSymbol name={icon} size={18} color={theme.primaryForeground} />
        </View>
      )}
      <Text style={[styles.label, selected === true && styles.labelSelected]}>{label}</Text>
      {chevron ? <ControlSymbol name="chevron-right" size={18} /> : null}
    </Pressable>
  );
}

function Group({
  title,
  children,
}: {
  readonly title: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(homeStyles);
  return (
    <>
      {title === undefined ? null : <Text style={styles.heading}>{title.toLocaleUpperCase()}</Text>}
      <View style={[styles.group, title !== undefined && styles.groupAfterHeading]}>
        {children}
      </View>
    </>
  );
}

function EntryGroup({
  group,
  onOpen,
}: {
  readonly group: HomeGroup;
  readonly onOpen: (screenQn: string) => void;
}): ReactNode {
  return (
    <Group title={group.title}>
      {group.entries.map((entry: HomeEntry, index) => (
        <Row
          key={entry.qualifiedName}
          testID={`nav-${entry.qualifiedName}`}
          label={entry.label}
          icon={entry.icon}
          ruled={index > 0}
          onPress={() => onOpen(entry.screen)}
        />
      ))}
    </Group>
  );
}

function WorkspaceSection({
  workspaces,
  activeId,
  onSelect,
}: {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <View testID="workspace-list">
      <Group title={t("kumiko.native.workspaces")}>
        {workspaces.map((workspace, index) => {
          const { id } = workspace.definition;
          return (
            <Row
              key={id}
              testID={`workspace-${id}`}
              label={workspaceLabel(t, workspace)}
              selected={id === activeId}
              ruled={index > 0}
              chevron={false}
              onPress={() => onSelect(id)}
            />
          );
        })}
      </Group>
    </View>
  );
}

export type WorkspaceChoice = {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
};

// The system search field belongs to the navigation header, so the screen hands it over like a list does.
function useMenuSearch(): string {
  const header = useContext(ScreenHeaderContext);
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const placeholder = searchHintOf(t("kumiko.nav.search"));
  useEffect(() => {
    header?.enableLargeTitle();
  }, [header]);
  useEffect(() => {
    header?.setSpec({ search: { placeholder, onChangeText: setQuery } });
    return () => header?.setSpec({});
  }, [header, placeholder]);
  return query;
}

export function HomeList({
  nodes,
  workspaceChoice,
  onSignOut,
}: {
  readonly nodes: readonly NavNode[];
  /** Absent when there is nothing to choose between. */
  readonly workspaceChoice: WorkspaceChoice | undefined;
  readonly onSignOut: () => void;
}): ReactNode {
  const nav = useNav();
  const styles = useThemedStyles(shellStyles);
  const home = useThemedStyles(homeStyles);
  const t = useTranslation();
  const query = useMenuSearch();
  const groups = useMemo(() => homeGroupsOf(nodes, t, query), [nodes, t, query]);
  return (
    <GapCollectorProvider collector={useGapBoard().collectorFor(HOME_SCREEN_ID)}>
      <ScrollView
        testID="nav-list"
        style={styles.fill}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {workspaceChoice === undefined ? null : <WorkspaceSection {...workspaceChoice} />}
        {groups.map((group) => (
          <EntryGroup
            key={group.title ?? group.entries[0]?.qualifiedName}
            group={group}
            onOpen={(screenQn) => nav.navigate({ screenId: lastSegment(screenQn) })}
          />
        ))}
        <Group title={undefined}>
          <Row
            testID="sign-out"
            label={t("kumiko.native.signOut")}
            ruled={false}
            chevron={false}
            onPress={onSignOut}
          />
        </Group>
        <View style={home.bottom} />
      </ScrollView>
    </GapCollectorProvider>
  );
}
