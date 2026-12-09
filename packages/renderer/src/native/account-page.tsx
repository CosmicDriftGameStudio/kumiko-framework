import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useNav } from "../app/nav.tsx";
import { workspaceLabel } from "../app/workspace-access.ts";
import { useTranslation } from "../index.ts";
import { useAccount, type WorkspaceChoice } from "./account-context.ts";
import { AccountSummaryHeader } from "./account-row.tsx";
import { Group, homeStyles, Row } from "./home-parts.tsx";
import { shellStyles } from "./shell-styles.ts";
import { useThemedStyles } from "./theme.tsx";

function WorkspaceSection({ workspaces, activeId, onSelect }: WorkspaceChoice): ReactNode {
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

/** The account page: who is signed in, the workspace choice when there is one, and signing out as a red row. */
export function AccountPage(): ReactNode {
  const t = useTranslation();
  const account = useAccount();
  const styles = useThemedStyles(shellStyles);
  const home = useThemedStyles(homeStyles);
  const nav = useNav();
  if (account === undefined) return null;
  return (
    <ScrollView
      testID="account-page"
      style={styles.fill}
      contentInsetAdjustmentBehavior="automatic"
    >
      <AccountSummaryHeader />
      {account.workspaceChoice === undefined ? null : (
        <WorkspaceSection {...account.workspaceChoice} />
      )}
      {account.entries.length === 0 ? null : (
        <View testID="account-entries">
          <Group title={undefined}>
            {account.entries.map((entry, index) => (
              <Row
                key={entry.screenId}
                testID={`account-entry-${entry.screenId}`}
                label={t(entry.label)}
                ruled={index > 0}
                onPress={() => nav.navigate({ screenId: entry.screenId })}
              />
            ))}
          </Group>
        </View>
      )}
      <Group title={undefined}>
        <Row
          testID="sign-out"
          label={t("kumiko.native.signOut")}
          ruled={false}
          chevron={false}
          destructive
          onPress={account.onSignOut}
        />
      </Group>
      <View style={home.bottom} />
    </ScrollView>
  );
}
