import type {
  ActionFormScreenDefinition,
  RowActionDrawer,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { useCallback, useMemo, useState } from "react";
import { mailtoDraftKey, readStored } from "../components/use-mailto-draft.ts";
import { useDraftStorage } from "../context/draft-storage-context.tsx";
import { type CurrentUser, useOptionalCurrentUser } from "../current-user.tsx";
import { DEFAULT_LOAD_ID_PARAM } from "./action-form-support.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { useNav } from "./nav.tsx";
import type { ProjectionDetailScreenWithTarget } from "./projection-detail-states.tsx";
import { lastSegment } from "./qn.ts";

export type DrawerLikeAction = Extract<ToolbarAction, { kind: "drawer" }> | RowActionDrawer;

export type DrawerTargetScreen = ActionFormScreenDefinition | ProjectionDetailScreenWithTarget;

type OpenDrawer = (
  action: DrawerLikeAction,
  initialValues?: Readonly<Record<string, unknown>>,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

type DrawerState = {
  readonly action: DrawerLikeAction;
  readonly initialValues: Readonly<Record<string, unknown>> | undefined;
  readonly recordId: string | undefined;
  readonly headingValues: Readonly<Record<string, unknown>> | undefined;
};

function isStoredDrawer(value: unknown): value is DrawerState {
  const action = propertyOf(value, "action");
  return (
    propertyOf(action, "kind") === "drawer" &&
    typeof propertyOf(action, "id") === "string" &&
    typeof propertyOf(action, "screen") === "string"
  );
}

function findDrawerScreen(
  schema: FeatureSchema,
  action: DrawerLikeAction,
): DrawerTargetScreen | undefined {
  // Same same-feature, short-id resolution as runNavigate — the drawer's
  // `screen` reference is scoped to schema.screens, not cross-feature.
  return schema.screens.find(
    (s): s is DrawerTargetScreen =>
      (s.type === "actionForm" || s.type === "projectionDetail") &&
      lastSegment(s.id) === action.screen,
  );
}

/** Everything that decides which record the form is about, so a draft never shows up on another one. */
export function actionFormDraftKey(
  user: CurrentUser | undefined,
  featureName: string,
  screen: ActionFormScreenDefinition,
  {
    entityId,
    prefill,
    searchParams,
  }: {
    readonly entityId: string | undefined;
    readonly prefill: unknown;
    readonly searchParams: Readonly<Record<string, string>>;
  },
): string | undefined {
  if (screen.mailto === undefined) return undefined;
  const recordParams = [
    ...(screen.urlPrefillFields ?? []),
    ...(screen.load === undefined ? [] : [screen.load.idParam ?? DEFAULT_LOAD_ID_PARAM]),
  ].map((name) => [name, searchParams[name]]);
  return mailtoDraftKey(user, featureName, screen.id, entityId, prefill, recordParams);
}

/** The draft key of the form a drawer shows. Behind a drawer the route names no record, so the row's values and a record-bound host's record go into it. */
function drawerFormDraftKey(
  schema: FeatureSchema,
  user: CurrentUser | undefined,
  {
    entityId,
    searchParams,
    hostRecordId,
  }: {
    readonly entityId: string | undefined;
    readonly searchParams: Readonly<Record<string, string>>;
    readonly hostRecordId: string | undefined;
  },
  state: DrawerState,
): string | undefined {
  const target = findDrawerScreen(schema, state.action);
  if (target?.type !== "actionForm") return undefined;
  const record = state.recordId ?? state.initialValues;
  return actionFormDraftKey(user, schema.featureName, target, {
    entityId,
    prefill: hostRecordId === undefined ? record : JSON.stringify([hostRecordId, record]),
    searchParams,
  });
}

/** `hostId` tells apart several drawer hosts on one page, so only the one that opened reopens. */
export function useDrawerAction(
  schema: FeatureSchema,
  hostId: string,
  hostRecordId?: string,
): {
  readonly drawerAction: DrawerLikeAction | null;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues: DrawerState["initialValues"];
  readonly drawerRecordId: string | undefined;
  readonly drawerDraftKey: string | undefined;
  readonly drawerHeadingValues: DrawerState["headingValues"];
  readonly openDrawer: OpenDrawer;
  readonly closeDrawer: () => void;
} {
  const nav = useNav();
  const user = useOptionalCurrentUser();
  const storage = useDraftStorage();
  const { screenId, entityId } = nav.route ?? {};
  // A drawer with an unsent mail reopens with its page; once the mail draft is discarded it stays shut.
  const openKey = mailtoDraftKey(user, "open", screenId, entityId, hostId, hostRecordId);
  const draftKeyOf = useCallback(
    (state: DrawerState) =>
      drawerFormDraftKey(
        schema,
        user,
        { entityId, searchParams: nav.searchParams, hostRecordId },
        state,
      ),
    [schema, user, entityId, nav.searchParams, hostRecordId],
  );
  const [drawerState, setDrawerState] = useState<DrawerState | null>(() => {
    const stored = readStored(storage, openKey);
    if (!isStoredDrawer(stored)) return null;
    const formKey = draftKeyOf(stored);
    return formKey !== undefined && storage.getDraftId(formKey) !== null ? stored : null;
  });
  const drawerDraftKey = drawerState === null ? undefined : draftKeyOf(drawerState);
  const drawerAction = drawerState?.action ?? null;
  const drawerScreen = useMemo(
    () => (drawerAction === null ? undefined : findDrawerScreen(schema, drawerAction)),
    [drawerAction, schema],
  );
  const openDrawer = useCallback<OpenDrawer>(
    (action, initialValues, recordId, headingValues) => {
      const next = { action, initialValues, recordId, headingValues };
      const target = findDrawerScreen(schema, action);
      if (openKey !== undefined && target?.type === "actionForm" && target.mailto !== undefined) {
        storage.setDraftId(openKey, JSON.stringify(next));
      }
      setDrawerState(next);
    },
    [schema, openKey, storage],
  );
  // Closing is the deliberate discard, and also how a saved form leaves.
  const closeDrawer = useCallback(() => {
    if (drawerDraftKey !== undefined) {
      storage.clearDraftId(drawerDraftKey);
      if (openKey !== undefined) storage.clearDraftId(openKey);
    }
    setDrawerState(null);
  }, [drawerDraftKey, openKey, storage]);
  return {
    drawerAction,
    drawerScreen,
    drawerInitialValues: drawerState?.initialValues,
    drawerRecordId: drawerState?.recordId,
    drawerDraftKey,
    drawerHeadingValues: drawerState?.headingValues,
    openDrawer,
    closeDrawer,
  };
}
