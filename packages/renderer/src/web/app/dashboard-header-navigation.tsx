import type { DashboardNavigateAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo } from "react";
import { buildProjectionToolbarActions } from "../../app/toolbar-actions.ts";
import { useGatedToolbarActions } from "../../app/use-gated-toolbar-actions.tsx";
import { ToolbarActionView } from "../../components/render-list-toolbar-action.tsx";
import type { Translate } from "../../headless/index.ts";
import { useNav, usePrimitives } from "../../index.ts";

const NO_REFETCH = async (): Promise<void> => {};

/** Record-less header links: only navigate actions, so no dispatcher or return host is needed. */
export function DashboardHeaderNavigation({
  screenId,
  actions,
  translate,
}: {
  readonly screenId: string;
  readonly actions: readonly DashboardNavigateAction[];
  readonly translate: Translate;
}): ReactNode {
  const nav = useNav();
  const { Button, Dialog, Banner, Grid } = usePrimitives();
  const resolved = useMemo(
    () =>
      buildProjectionToolbarActions({
        toolbarActions: actions,
        translate,
        dispatcher: undefined,
        nav,
        refetch: NO_REFETCH,
        host: undefined,
      }),
    [actions, translate, nav],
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
              Button={Button}
              Dialog={Dialog}
              Banner={Banner}
            />
          ))}
        </Grid>
      )}
    </>
  );
}
