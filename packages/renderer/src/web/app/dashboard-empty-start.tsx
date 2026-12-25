import type { DashboardEmptyStart } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext } from "react";
import type { Translate } from "../../headless/index.ts";
import { usePrimitives } from "../../index.ts";
import { LoadingState } from "../widgets/states.tsx";
import { DashboardHeaderNavigation } from "./dashboard-header-navigation.tsx";
import { DashboardQueryContext, useDashboardQuery } from "./dashboard-shared.tsx";

type StartEnvelope = { readonly rows?: readonly unknown[]; readonly total?: number };

/** Shows the first-run state instead of `children` while there is no record at all; on a failed query the dashboard shows as usual. */
export function DashboardEmptyStartGate({
  emptyStart,
  featureName,
  screenId,
  screenTitle,
  headerSlotAvailable,
  titleInBar,
  translate,
  children,
}: {
  readonly emptyStart: DashboardEmptyStart;
  readonly featureName: string;
  readonly screenId: string;
  readonly screenTitle: string | undefined;
  readonly headerSlotAvailable: boolean;
  readonly titleInBar: boolean;
  readonly translate: Translate;
  readonly children: ReactNode;
}): ReactNode {
  const { Heading, PageHeader } = usePrimitives();
  const { refetchAll } = useContext(DashboardQueryContext);
  const { data, error, loading } = useDashboardQuery<StartEnvelope>(emptyStart.query, {});
  if (data === null && loading) return <LoadingState rows={3} />;
  const isEmpty =
    error === null && data !== null && (data.rows ?? []).length === 0 && !((data.total ?? 0) > 0);
  if (!isEmpty) return children;
  const actions = emptyStart.actions.map((action, index) => ({
    ...action,
    style: index === 0 ? ("primary" as const) : ("secondary" as const),
  }));
  return (
    <>
      {screenTitle !== undefined && headerSlotAvailable && (
        <PageHeader {...(titleInBar ? { title: screenTitle } : { bodyTitle: true })} />
      )}
      {screenTitle !== undefined && !titleInBar && (
        <Heading variant="page" testId={`dashboard-${screenId}-title`}>
          {screenTitle}
        </Heading>
      )}
      <div className="flex flex-col items-center gap-4 py-12 text-center">
        <h2 className="text-lg font-semibold">{translate(emptyStart.title)}</h2>
        {/* On a phone the choices stack at one width. */}
        <div className="max-sm:self-stretch max-sm:[&_button]:w-full">
          <DashboardHeaderNavigation
            featureName={featureName}
            screenId={screenId}
            actions={actions}
            translate={translate}
            refetchAll={refetchAll}
          />
        </div>
      </div>
    </>
  );
}
