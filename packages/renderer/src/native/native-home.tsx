import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { WorkspaceSchema } from "../app/feature-schema.ts";
import { useNav } from "../app/nav.tsx";
import { workspaceLabel } from "../app/workspace-access.ts";
import type { NavNode } from "../headless/index.ts";
import { lastSegment, useTranslation } from "../index.ts";
import { GapCollectorProvider } from "./placeholders.tsx";
import { HOME_SCREEN_ID, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { useThemedStyles } from "./theme.tsx";

function NavList({
  nodes,
  onOpen,
}: {
  readonly nodes: readonly NavNode[];
  readonly onOpen: (screenQn: string) => void;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  // Provider-fed and target-only entries have no screen to open; only their screen-bearing descendants show.
  const rows = (list: readonly NavNode[]): ReactNode =>
    list.map((node) => (
      <View key={node.qualifiedName}>
        {node.screen === undefined ? (
          node.children.length > 0 ? (
            <Text style={styles.group}>{t(node.label)}</Text>
          ) : null
        ) : (
          <Pressable
            role="button"
            testID={`nav-${node.qualifiedName}`}
            style={styles.navRow}
            onPress={() => {
              if (node.screen !== undefined) onOpen(node.screen);
            }}
          >
            <Text style={styles.navLabel}>{t(node.label)}</Text>
          </Pressable>
        )}
        {rows(node.children)}
      </View>
    ));
  return <>{rows(nodes)}</>;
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
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  return (
    <View testID="workspace-list">
      <Text style={styles.group}>{t("kumiko.native.workspaces")}</Text>
      {workspaces.map((workspace) => {
        const { id } = workspace.definition;
        const selected = id === activeId;
        return (
          <Pressable
            key={id}
            role="button"
            testID={`workspace-${id}`}
            accessibilityState={{ selected }}
            style={[styles.navRow, selected && styles.navRowSelected]}
            onPress={() => onSelect(id)}
          >
            <Text style={[styles.navLabel, selected && styles.navLabelSelected]}>
              {workspaceLabel(t, workspace)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export type WorkspaceChoice = {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
};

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
  const t = useTranslation();
  return (
    <GapCollectorProvider collector={useGapBoard().collectorFor(HOME_SCREEN_ID)}>
      <ScrollView testID="nav-list" style={styles.fill}>
        {workspaceChoice === undefined ? null : <WorkspaceSection {...workspaceChoice} />}
        <NavList
          nodes={nodes}
          onOpen={(screenQn) => nav.navigate({ screenId: lastSegment(screenQn) })}
        />
        <Pressable
          role="button"
          testID="sign-out"
          style={[styles.navRow, styles.signOutRow]}
          onPress={onSignOut}
        >
          <Text style={styles.navLabel}>{t("kumiko.native.signOut")}</Text>
        </Pressable>
      </ScrollView>
    </GapCollectorProvider>
  );
}
