import type { DashboardNavigateAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo } from "react";
import { useDrawerAction } from "../../app/action-form-body.tsx";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { renderDetailInDrawer } from "../../app/projection-detail-body.tsx";
import { renderProjectionDrawerHost } from "../../app/projection-drawer-host.tsx";
import { buildProjectionToolbarActions } from "../../app/toolbar-actions.ts";
import { useGatedToolbarActions } from "../../app/use-gated-toolbar-actions.tsx";
import { ToolbarActionView } from "../../components/render-list-toolbar-action.tsx";
import type { Translate } from "../../headless/index.ts";
import { useAppFeatures, useNav, usePrimitives, useUserRoles } from "../../index.ts";

const NO_REFETCH = async (): Promise<void> => {};

/** Record-less header buttons: navigate or drawer actions, so no dispatcher or return host is needed. */
export function DashboardHeaderNavigation({
  featureName,
  screenId,
  actions,
  translate,
  refetchAll,
  primaryIconOnly = false,
}: {
  /** The primary button shows its icon alone, its label stays the accessible name. */
  readonly primaryIconOnly?: boolean;
  readonly featureName: string;
  readonly refetchAll: () => Promise<void>;
  readonly screenId: string;
  readonly actions: readonly DashboardNavigateAction[];
  readonly translate: Translate;
}): ReactNode {
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const schema = useMemo<FeatureSchema>(
    () =>
      appFeatures.find((feature) => feature.featureName === featureName) ?? {
        featureName,
        entities: {},
        screens: [],
      },
    [appFeatures, featureName],
  );
  const drawer = useDrawerAction(schema, "headerNavigation");
  const { openDrawer } = drawer;
  const { Button, Dialog, Banner, Grid } = usePrimitives();
  const resolved = useMemo(
    () =>
      buildProjectionToolbarActions({
        toolbarActions: actions,
        translate,
        dispatcher: undefined,
        nav,
        refetch: NO_REFETCH,
        openDrawer,
        host: undefined,
      }),
    [actions, translate, nav, openDrawer],
  );
  const { actions: gated, gateQueries } = useGatedToolbarActions(actions, resolved);
  return (
    <>
      {gateQueries}
      {gated !== undefined && (
        <Grid columns="auto" testId={`dashboard-${screenId}-navigation`}>
          {gated.map((action) => (
            <ToolbarActionView
              key={action.id}
              action={action}
              iconOnly={primaryIconOnly && action.style === "primary"}
              Button={Button}
              Dialog={Dialog}
              Banner={Banner}
            />
          ))}
        </Grid>
      )}
      {actions.some((action) => action.kind === "drawer") &&
        renderProjectionDrawerHost({
          schema,
          translate,
          userRoles,
          drawer,
          refreshRows: refetchAll,
          renderDetail: renderDetailInDrawer,
        })}
    </>
  );
}
