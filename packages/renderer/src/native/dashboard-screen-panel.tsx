import type { DashboardScreenPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { navigateTargetAllows } from "../app/screen-access.ts";
import { screenTitleKey } from "../app/shell-breadcrumb.ts";
import type { Translate } from "../headless/index.ts";
import { useAppFeatures, useUserRoles } from "../index.ts";
import { Group, Row } from "./home-parts.tsx";

/** An embedded screen is a whole screen of its own here: a row that opens it, drawn like the menu rows. */
export function ScreenPanelRow({
  panel,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly translate: Translate;
}): ReactNode {
  const nav = useNav();
  const features = useAppFeatures();
  const roles = useUserRoles();
  const target = { screenId: lastSegment(panel.screen) };
  const titleKey = screenTitleKey(target.screenId);
  const title = translate(titleKey);
  // Like the web tile: an explicit panel label, else the screen's own title, else its id.
  const rowLabel =
    panel.label !== undefined
      ? translate(panel.label)
      : title === titleKey
        ? target.screenId
        : title;
  if (!navigateTargetAllows({ screen: target.screenId }, features, roles)) return null;
  return (
    <Group title={undefined}>
      <Row
        testID={`dashboard-panel-${panel.id}`}
        label={rowLabel}
        ruled={false}
        onPress={() => nav.navigate(target)}
      />
    </Group>
  );
}
