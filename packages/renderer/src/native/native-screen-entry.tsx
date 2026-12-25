import type { ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { hasRowClickTarget } from "../app/app-boot.ts";
import type { AppSchema } from "../app/feature-schema.ts";
import { ScreenGates } from "../app/kumiko-screen.tsx";
import { type NavRoute, useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { findRowClickAction } from "../app/row-actions.ts";
import { findEditScreenForEntity, rowTargetScreenIdFor } from "../app/screen-lookup.ts";
import {
  ErrorBoundary,
  hasDetailScreen,
  KumikoScreen,
  navigateWithReturnTo,
  ScreenMissingState,
  useTranslation,
} from "../index.ts";
import { AndroidDialogHost } from "./android-dialog.tsx";
import { DroppedToolbarGaps } from "./dropped-toolbar-gaps.tsx";
import { GapCollectorProvider } from "./placeholders.tsx";
import { NativeProjectionDetail } from "./projection-detail.tsx";
import { RowsOpenOwnPageContext } from "./row-detail-store.ts";
import { routeKey, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { SheetStackHost } from "./system-sheet.tsx";
import { useThemedStyles } from "./theme.tsx";

// A `rowClick` action wins over the entity's detail page, as in the browser. Only a finished page
// (detail or hand-built) is opened by the tap itself: a form or a drawer behind the row stays an action
// of the page drawn from it.
function rowsOpenOwnPage(
  features: AppSchema["features"],
  screen: AppSchema["features"][number]["screens"][number],
): boolean {
  if (screen.type !== "entityList" && screen.type !== "projectionList") return false;
  const rowClick = findRowClickAction(screen.rowActions);
  if (rowClick === undefined)
    return screen.type === "entityList" && hasDetailScreen(features, screen.entity);
  if (rowClick.kind !== "navigate") return false;
  if (rowClick.screen === undefined) return hasDetailScreen(features, rowClick.entity);
  const targetId = lastSegment(rowClick.screen);
  return features.some((feature) =>
    feature.screens.some(
      (candidate) =>
        (candidate.type === "projectionDetail" || candidate.type === "custom") &&
        lastSegment(candidate.id) === targetId,
    ),
  );
}

export function ScreenEntry({
  app,
  route,
  sectionId,
}: {
  readonly app: AppSchema;
  readonly route: NavRoute;
  /** Set: the page of one related list of the record, not the record itself. */
  readonly sectionId?: string;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  const board = useGapBoard();
  const nav = useNav();
  const owner = app.features.find((feature) =>
    feature.screens.some((screen) => screen.id === route.screenId),
  );
  const screen = owner?.screens.find((candidate) => candidate.id === route.screenId);
  if (owner === undefined || screen === undefined) {
    return <ScreenMissingState screenQn={route.screenId} />;
  }
  const features = app.features;
  const rowClickPossible = hasRowClickTarget(app, screen, undefined);
  const onRowClick = rowClickPossible
    ? (row: { readonly id: string }, entityName: string): void => {
        const host = {
          screenId: route.screenId,
          ...(route.entityId !== undefined && { entityId: route.entityId }),
        };
        if (hasDetailScreen(features, entityName)) {
          navigateWithReturnTo(nav, { entity: entityName, id: row.id }, host);
          return;
        }
        const editScreen = findEditScreenForEntity(features, entityName);
        if (editScreen !== undefined) {
          navigateWithReturnTo(nav, { screenId: editScreen.id, entityId: row.id }, host);
        }
      }
    : undefined;
  const rowTargetScreenId =
    rowClickPossible && screen.type === "entityList"
      ? rowTargetScreenIdFor(features, screen.entity)
      : undefined;
  return (
    <GapCollectorProvider collector={board.collectorFor(routeKey(route))}>
      <DroppedToolbarGaps>
        <ErrorBoundary
          scope="screen"
          fallback={({ error, reset }) => (
            <View style={styles.center} testID="screen-crashed">
              <Text style={styles.message}>
                {t("kumiko.native.screenCrashed", { message: error.message })}
              </Text>
              <Pressable role="button" style={styles.retry} onPress={reset}>
                <Text style={styles.retryLabel}>{t("kumiko.native.retry")}</Text>
              </Pressable>
            </View>
          )}
        >
          <SheetStackHost>
            {Platform.OS === "android" ? <AndroidDialogHost /> : null}
            {screen.type === "projectionDetail" ? (
              <ScreenGates
                schema={owner}
                screen={screen}
                qn={`${owner.featureName}:screen:${screen.id}`}
                entityId={route.entityId}
              >
                <NativeProjectionDetail
                  key={route.entityId}
                  schema={owner}
                  screen={screen}
                  entityId={route.entityId}
                  sectionId={sectionId}
                />
              </ScreenGates>
            ) : (
              <RowsOpenOwnPageContext value={rowsOpenOwnPage(features, screen)}>
                <KumikoScreen
                  schema={owner}
                  qn={`${owner.featureName}:screen:${screen.id}`}
                  {...(route.entityId !== undefined && { entityId: route.entityId })}
                  {...(onRowClick !== undefined && { onRowClick })}
                  {...(rowTargetScreenId !== undefined && { rowTargetScreenId })}
                />
              </RowsOpenOwnPageContext>
            )}
          </SheetStackHost>
        </ErrorBoundary>
      </DroppedToolbarGaps>
    </GapCollectorProvider>
  );
}
