import type { DashboardScreenPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { navigateTargetAllows } from "../app/screen-access.ts";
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
  if (!navigateTargetAllows({ screen: target.screenId }, features, roles)) return null;
  return (
    <Group title={undefined}>
      <Row
        testID={`dashboard-panel-${panel.id}`}
        label={panel.label === undefined ? target.screenId : translate(panel.label)}
        ruled={false}
        onPress={() => nav.navigate(target)}
      />
    </Group>
  );
}
