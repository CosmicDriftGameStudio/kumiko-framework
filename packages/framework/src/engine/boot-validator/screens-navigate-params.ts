import type {
  DashboardScreenDefinition,
  RowAction,
  RowFieldExtractor,
  ScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import type { NavigateSourceScreenType } from "./screens-navigate-target.ts";
import {
  readsNavigateParamsAsFormPrefill,
  rowFieldExtractorKeys,
  validateDrawerPrefillKeys,
} from "./screens-prefill.ts";

function validateDashboardNavigateParams(
  where: string,
  targetDescriptor: string,
  params: RowFieldExtractor,
  dashboard: DashboardScreenDefinition,
): void {
  const { filter, record, timeRange } = dashboard;
  const readIds = [filter?.id, record?.param, timeRange?.id].filter(
    (id): id is string => id !== undefined,
  );
  if (readIds.length === 0) {
    throw bootRuleError(SCREEN_ACTION_RULES.navigateParamsDashboardNoReader, {
      message:
        `${where} sets ` +
        `params on navigate-target ${targetDescriptor} (dashboard) — target dashboard declares no ` +
        `filter, time range or record binding — params would be a no-op. Remove the params extractor, or add a \`filter\` (or a \`record\` binding) to the ` +
        `target dashboard so it has somewhere to read the value from.`,
    });
  }
  const extractedKeys = rowFieldExtractorKeys(params);
  if (!readIds.some((id) => extractedKeys.includes(id))) {
    const readDescriptor =
      filter !== undefined && readIds.length === 1
        ? `filter id is "${filter.id}"`
        : `URL params are [${readIds.join(", ")}]`;
    throw bootRuleError(SCREEN_ACTION_RULES.navigateParamsDashboardKeyMismatch, {
      message:
        `${where} sets ` +
        `params [${extractedKeys.join(
          ", ",
        )}] on navigate-target ${targetDescriptor} (dashboard) whose ` +
        `${readDescriptor} — none of the extracted keys match, so the value would stay ` +
        `unset. Fix the params extractor to produce one of these keys, or remove it.`,
    });
  }
}

function throwNavigateParamsIgnored(
  where: string,
  targetDescriptor: string,
  targetScreen: ScreenDefinition,
  { entityId, screenEntity }: { entityId?: string; screenEntity: string | undefined },
): never {
  const isEntityEditUpdate = targetScreen.type === "entityEdit";
  const updateCause =
    entityId !== undefined
      ? `explicit entityId "${entityId}"`
      : `same entity "${screenEntity}" auto-fills row["id"]`;
  const reason = isEntityEditUpdate
    ? `resolves to UPDATE mode (${updateCause})`
    : `screen type "${targetScreen.type}"`;
  throw bootRuleError(SCREEN_ACTION_RULES.navigateParamsTargetIgnoresParams, {
    message:
      `${where} ` +
      `sets params on navigate-target ${targetDescriptor} which ${reason} — only actionForm, ` +
      `secretMint and entityEdit-create targets read URL search params as initial values. Remove ` +
      `the params extractor or retarget to an actionForm / secretMint / cross-entity ` +
      `entityEdit-create screen.`,
  });
}

// Navigate rowAction → target-screen params validity. Shared by
// entityList and projectionList — projectionList has no
// `screen.entity`, so there's no same-entity row["id"] auto-fill case: any
// entityEdit target without an explicit entityId reaches create there.
//
// Dashboard targets also read URL search params — but only for the single
// `filter.id` a dashboard declares (useFilterParams in dashboard-body.tsx
// seeds its value from `nav.searchParams[filter.id]`). A dashboard with no
// `filter` has nowhere for the value to land, and a params extractor whose
// keys don't include the filter's id would silently miss it — both are boot
// errors instead of a silently-empty dashboard.
export function validateRowActionNavigateParams(
  site: ScreenSite<NavigateSourceScreenType> & { readonly screenEntity: string | undefined },
  action: RowAction,
  target: { readonly featureName: string; readonly screen: ScreenDefinition } | undefined,
  actionLabel: "rowAction" | "emptyState action" = "rowAction",
): void {
  const { screenEntity } = site;
  // skip: not a navigate-with-params action — nothing to validate here.
  if (action.kind !== "navigate" || action.params === undefined) return;
  // skip: unresolvable/custom target already reported (or exempt) elsewhere.
  if (target === undefined || target.screen.type === "custom") return;
  // skip: entityList/projectionList targets also read URL search params (Tier
  // 2.7c filter-prefill, see use-list-url-state.ts: `<screenId>.q/.sort/
  // .dir/.page/.f.<field>`), not just actionForm/entityEdit-create.
  if (target.screen.type === "entityList" || target.screen.type === "projectionList") return;

  const where = `${site.where} ${actionLabel} "${action.id}"`;
  const targetDescriptor =
    action.screen !== undefined ? `"${action.screen}"` : `entity "${action.entity}"`;

  if (target.screen.type === "dashboard") {
    validateDashboardNavigateParams(where, targetDescriptor, action.params, target.screen);
    // skip: a read id is present and the extractor's keys cover it — valid dashboard deep-link.
    return;
  }

  if (!readsNavigateParamsAsFormPrefill(target.screen, action.entityId, screenEntity)) {
    throwNavigateParamsIgnored(where, targetDescriptor, target.screen, {
      entityId: action.entityId,
      screenEntity,
    });
  }

  const formTarget = target.screen;
  // skip: only inline form targets can submit what was prefilled.
  if (formTarget.type !== "actionForm" && formTarget.type !== "secretMint") return;
  if (formTarget.submitPrefilled === true) {
    validateDrawerPrefillKeys(
      where,
      "navigate-target",
      action.screen ?? `entity "${action.entity}"`,
      formTarget,
      action.params,
    );
  }
}
