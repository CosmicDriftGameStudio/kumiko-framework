import type { DashboardHeaderCsvAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo } from "react";
import { buildExportCsvToolbarAction } from "../../app/export-csv-toolbar-action.ts";
import { useTextFileSaver } from "../../app/text-file-saver-context.tsx";
import { useGatedToolbarActions } from "../../app/use-gated-toolbar-actions.tsx";
import { ToolbarActionView } from "../../components/render-list-toolbar-action.tsx";
import { useDispatcher } from "../../context/dispatcher-context.tsx";
import type { Translate } from "../../headless/index.ts";
import { usePrimitives } from "../../index.ts";
import { panelPayload, type ScreenParams } from "./dashboard-shared.tsx";

/** CSV download buttons of the dashboard header; each runs its query with the screen's current filter, range and record params. Draws nothing where the platform cannot save a file. */
export function DashboardHeaderCsvActions({
  screenId,
  actions,
  screenParams,
  translate,
}: {
  readonly screenId: string;
  readonly actions: readonly DashboardHeaderCsvAction[];
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const { Button, Dialog, Banner, Grid } = usePrimitives();
  const dispatcher = useDispatcher();
  const saveTextFile = useTextFileSaver();
  const payload = useMemo(() => panelPayload({}, screenParams), [screenParams]);
  const resolved = useMemo(
    () =>
      saveTextFile === undefined
        ? []
        : actions.map((action) =>
            buildExportCsvToolbarAction(action, translate, dispatcher, payload, saveTextFile),
          ),
    [actions, translate, dispatcher, payload, saveTextFile],
  );
  const { actions: gated, gateQueries } = useGatedToolbarActions(actions, resolved);
  if (resolved.length === 0) return null;
  return (
    <>
      {gateQueries}
      {gated !== undefined && (
        <Grid columns="auto" testId={`dashboard-${screenId}-csv-actions`}>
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
