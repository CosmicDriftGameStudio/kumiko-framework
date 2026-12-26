import type {
  DashboardPanelDefinition,
  DashboardScreenPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext } from "react";
import { Alert, Platform } from "react-native";
import { useDashboardRow } from "../app/dashboard-row-disclosure.tsx";
import { useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { navigateTargetAllows } from "../app/screen-access.ts";
import { screenTitleKey } from "../app/shell-breadcrumb.ts";
import type { Translate } from "../headless/index.ts";
import { useAppFeatures, useTranslation, useUserRoles } from "../index.ts";
import { showAndroidDialog } from "./android-dialog.tsx";
import { Row } from "./home-parts.tsx";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

/**
 * A folding row can offer a second way into the same thing (a panel of the same row without an
 * action word, shown under the same condition). Natively it gets no row of its own: the first row asks.
 */
export function foldWaysIntoRows(panels: readonly DashboardPanelDefinition[]): {
  readonly panels: readonly DashboardPanelDefinition[];
  readonly ways: ReadonlyMap<string, readonly DashboardScreenPanel[]>;
} {
  const ways = new Map<string, DashboardScreenPanel[]>();
  const folded = new Set<string>();
  const screens = panels.filter((panel) => panel.kind === "screen");
  for (const lead of screens) {
    if (lead.collapsed?.actionLabel === undefined) continue;
    for (const way of screens) {
      if (
        way.collapsed?.row !== lead.collapsed.row ||
        way.collapsed.actionLabel !== undefined ||
        folded.has(way.id) ||
        JSON.stringify(way.visibleWhen) !== JSON.stringify(lead.visibleWhen)
      )
        continue;
      folded.add(way.id);
      ways.set(lead.id, [...(ways.get(lead.id) ?? []), way]);
    }
  }
  return { panels: panels.filter((panel) => !folded.has(panel.id)), ways };
}

type Choice = { readonly label: string; readonly onPress: () => void };

function useChoiceQuestion(): (title: string, choices: readonly Choice[]) => void {
  const t = useTranslation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  return (title, choices) => {
    const cancel = { text: t("kumiko.actions.cancel"), style: "cancel" as const };
    const buttons = choices.map(({ label, onPress }) => ({ text: label, onPress }));
    if (Platform.OS === "android") showAndroidDialog({ title, buttons: [cancel, ...buttons] });
    else if (Platform.OS === "ios")
      presentSheet(
        {
          title,
          options: [...choices.map((choice) => choice.label), cancel.text],
          cancelButtonIndex: choices.length,
        },
        (index) => choices[index]?.onPress(),
      );
    else Alert.alert(title, undefined, [cancel, ...buttons]);
  };
}

/** An embedded screen is a whole screen of its own here: a row that opens it, drawn like the menu rows. */
export function ScreenPanelRow({
  panel,
  translate,
  gate,
  ways = [],
  ruled = false,
}: {
  readonly panel: DashboardScreenPanel;
  readonly translate: Translate;
  /** Set while the state behind a folding row is loading or could not be loaded. */
  readonly gate?: { readonly verdict: "loading" | "error"; readonly retry: () => void };
  readonly ways?: readonly DashboardScreenPanel[];
  /** A separator above: every row of a shared card but the first. */
  readonly ruled?: boolean;
}): ReactNode {
  const t = useTranslation();
  const row = useDashboardRow(panel);
  const nav = useNav();
  const features = useAppFeatures();
  const roles = useUserRoles();
  const ask = useChoiceQuestion();
  const allowed = [panel, ...ways].filter((way) =>
    navigateTargetAllows({ screen: lastSegment(way.screen) }, features, roles),
  );
  const [first] = allowed;
  const target = { screenId: lastSegment((first ?? panel).screen) };
  const titleKey = screenTitleKey(target.screenId);
  const title = translate(titleKey);
  // Like the web tile: an explicit panel label, else the screen's own title, else its id.
  const rowLabel =
    panel.label !== undefined
      ? translate(panel.label)
      : title === titleKey
        ? target.screenId
        : title;
  if (first === undefined) return null;
  const sentence =
    panel.collapsed?.hint === undefined ? undefined : translate(panel.collapsed.hint);
  const state =
    gate?.verdict === "loading"
      ? t("kumiko.widget.loading")
      : gate?.verdict === "error"
        ? t("kumiko.dashboard.panel.error.title", { label: rowLabel })
        : panel.statusBadge === undefined || row === undefined
          ? undefined
          : translate(panel.statusBadge.label);
  const open = (screen: string): void => nav.navigate({ screenId: lastSegment(screen) });
  const press = (): void => {
    if (gate !== undefined) gate.retry();
    else if (allowed.length === 1) open(first.screen);
    else
      ask(
        rowLabel,
        allowed.map((way) => ({
          label: translate(way.collapsed?.wayLabel ?? screenTitleKey(lastSegment(way.screen))),
          onPress: () => open(way.screen),
        })),
      );
  };
  return (
    <Row
      testID={`dashboard-panel-${panel.id}`}
      label={rowLabel}
      hint={state ?? sentence}
      hintNote={state === undefined ? undefined : sentence}
      chevron="always"
      ruled={ruled}
      onPress={gate?.verdict === "loading" ? undefined : press}
    />
  );
}
