import { Fragment, type ReactNode, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { useNav } from "../app/nav.tsx";
import { navigateTargetAllows } from "../app/screen-access.ts";
import { workspaceLabel } from "../app/workspace-access.ts";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { useTranslation } from "../index.ts";
import {
  type AccountContextValue,
  type AccountEntry,
  useAccount,
  type WorkspaceChoice,
} from "./account-context.ts";
import { AccountSummaryHeader } from "./account-row.tsx";
import {
  AccountSubpageBackGuard,
  type PasswordPage,
  passwordChangedOf,
  useAccountSubpageTitle,
} from "./account-subpage.tsx";
import { openAppLink } from "./app-links.tsx";
import { ChangePasswordPage } from "./change-password-page.tsx";
import { EmailRequestPage } from "./email-request-page.tsx";
import { Group, homeStyles, Row } from "./home-parts.tsx";
import { shellStyles } from "./shell-styles.ts";
import { useSignOutQuestion } from "./sign-out-question.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const versionStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    line: { fontSize: 13, textAlign: "center", color: colors.mutedForeground, marginTop: 16 },
    links: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      columnGap: 20,
      marginTop: 24,
      paddingHorizontal: 16,
    },
    link: { fontSize: 13, color: colors.mutedForeground, textDecorationLine: "underline" },
  }),
);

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
function passwordOptionsOf(account: AccountContextValue): {
  readonly canChangePassword: boolean;
  readonly canResetByMail: boolean;
} {
  const actions = account.accountActions;
  return {
    canChangePassword: actions?.changePassword === true || actions?.resetPassword === true,
    canResetByMail:
      actions?.resetPassword === true &&
      account.serverUrl !== undefined &&
      (account.user.email?.trim() ?? "") !== "",
  };
}

function AccountEntryRow({
  entry,
  ruled,
  onPress,
}: {
  readonly entry: AccountEntry;
  readonly ruled: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const t = useTranslation();
  const hint = entry.useHint?.();
  return (
    <Row
      testID={`account-entry-${entry.screenId}`}
      icon={entry.icon}
      chevron="always"
      label={t(entry.label)}
      hint={hint === undefined || hint === "" ? undefined : t(hint)}
      hintAttention
      ruled={ruled}
      onPress={onPress}
    />
  );
}

function cardsOf(entries: readonly AccountEntry[]): readonly (readonly AccountEntry[])[] {
  const cards: AccountEntry[][] = [];
  for (const entry of entries) {
    const card = cards.at(-1);
    if (card !== undefined && card[0]?.group === entry.group) card.push(entry);
    else cards.push([entry]);
  }
  return cards;
}

function PasswordRow({
  ruled,
  onPress,
}: {
  readonly ruled: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <View testID="account-change-password-group">
      <Row
        testID="account-change-password"
        icon="lock"
        chevron="always"
        label={t("kumiko.native.account.changePassword")}
        ruled={ruled}
        onPress={onPress}
      />
    </View>
  );
}

export function AccountPage(): ReactNode {
  const t = useTranslation();
  const account = useAccount();
  const styles = useThemedStyles(shellStyles);
  const home = useThemedStyles(homeStyles);
  const version = useThemedStyles(versionStyles);
  const nav = useNav();
  const features = useAppFeatures();
  const roles = useUserRoles();
  const askSignOut = useSignOutQuestion();
  const [passwordPage, setPasswordPage] = useState<PasswordPage>("none");
  useAccountSubpageTitle(passwordPage);
  if (account === undefined) return null;
  const { canChangePassword, canResetByMail } = passwordOptionsOf(account);
  if (passwordPage === "change") {
    return (
      <>
        <AccountSubpageBackGuard onBack={() => setPasswordPage("none")} />
        <ChangePasswordPage
          onDone={passwordChangedOf(account)}
          onForgotPassword={canResetByMail ? () => setPasswordPage("forgot") : undefined}
          onBack={() => setPasswordPage("none")}
        />
      </>
    );
  }
  if (passwordPage === "forgot" && account.serverUrl !== undefined) {
    return (
      <>
        <AccountSubpageBackGuard onBack={() => setPasswordPage("change")} />
        <EmailRequestPage
          serverUrl={account.serverUrl}
          flow="reset-password"
          initialEmail={account.user.email?.trim() ?? ""}
          backLabelKey="kumiko.native.emailRequest.backToAccount"
          sentKey="kumiko.native.emailRequest.sentSignedIn"
          onBack={() => setPasswordPage("change")}
        />
      </>
    );
  }
  const links = account.links ?? [];
  const entries = account.entries.filter((entry) =>
    navigateTargetAllows({ screen: entry.screenId }, features, roles),
  );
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
      {entries.length === 0 ? null : (
        <View testID="account-entries">
          {cardsOf(entries).map((card) => {
            const group = card[0]?.group;
            return (
              <Group key={card[0]?.screenId} title={group === undefined ? undefined : t(group)}>
                {card.map((entry, index) => (
                  <Fragment key={entry.screenId}>
                    <AccountEntryRow
                      entry={entry}
                      ruled={index > 0}
                      onPress={() => nav.navigate({ screenId: entry.screenId })}
                    />
                    {canChangePassword && entry.withPasswordRow === true ? (
                      <PasswordRow ruled onPress={() => setPasswordPage("change")} />
                    ) : null}
                  </Fragment>
                ))}
              </Group>
            );
          })}
        </View>
      )}
      {canChangePassword && !entries.some((entry) => entry.withPasswordRow === true) ? (
        <Group title={undefined}>
          <PasswordRow ruled={false} onPress={() => setPasswordPage("change")} />
        </Group>
      ) : null}
      <Group title={undefined}>
        <Row
          testID="sign-out"
          label={t("kumiko.native.signOut")}
          ruled={false}
          chevron={false}
          destructive
          onPress={() => askSignOut(account.onSignOut)}
        />
      </Group>
      {links.length === 0 ? null : (
        <View testID="account-links" style={version.links}>
          {links.map((link, index) => (
            <Pressable
              key={link.url}
              role="link"
              testID={`account-link-${index}`}
              hitSlop={12}
              onPress={() => openAppLink(link.url)}
            >
              <Text style={version.link}>{t(link.label)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {account.appVersion === undefined ? null : (
        <Text testID="account-version" style={version.line}>
          {t("kumiko.native.account.version", { version: account.appVersion })}
        </Text>
      )}
      <View style={home.bottom} />
    </ScrollView>
  );
}
