import type { FeatureDefinition } from "../types/index.ts";
import type { DashboardScreenPanel, ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { validateDashboardPanelVisibleWhen } from "./screens-dashboard-panel-options.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import { findScreenByQn, resolveScreenTargetQn } from "./screens-nav-targets.ts";

const EMBEDDABLE_SCREEN_TYPES: ReadonlySet<ScreenDefinition["type"]> = new Set([
  "projectionList",
  "projectionDetail",
  "actionForm",
  "secretMint",
  "configEdit",
  "secretsEdit",
]);

type EmbedHost = {
  readonly context: string;
  readonly featureName: string;
  readonly featureMap: ReadonlyMap<string, FeatureDefinition>;
  readonly hasRecord: boolean | undefined;
};

function validateEmbeddableScreenRef(
  host: EmbedHost,
  prop: "screen" | "fallback",
  ref: string,
): ScreenDefinition {
  const { context } = host;
  const targetQn = resolveScreenTargetQn(host.featureName, ref);
  const target = findScreenByQn(host.featureMap, targetQn);
  if (target === undefined) {
    throw bootRuleError(DASHBOARD_RULES.embeddedScreenUnresolved, {
      message:
        `${context} ${prop} "${ref}" does not resolve to a registered screen (checked "${targetQn}"). ` +
        `Use a same-feature short id or a cross-feature QN "<feature>:screen:<id>".`,
    });
  }
  if (!EMBEDDABLE_SCREEN_TYPES.has(target.type)) {
    throw bootRuleError(DASHBOARD_RULES.embeddedScreenType, {
      message:
        `${context} embeds "${targetQn}" of type "${target.type}", which can't be embedded — allowed: ` +
        `${[...EMBEDDABLE_SCREEN_TYPES].join(", ")}. Use a custom panel for app components.`,
    });
  }
  // The tile hands the dashboard's bound record id to the detail screen; without a binding it has no id.
  // undefined = host unknown (extension-selector panels), checked nowhere else.
  if (target.type === "projectionDetail" && host.hasRecord === false) {
    throw bootRuleError(DASHBOARD_RULES.embeddedDetailWithoutRecord, {
      message:
        `${context} embeds "${targetQn}", a projectionDetail, but the host dashboard has no record binding ` +
        `to take its id from. Add record: { param } to the dashboard or embed another screen type.`,
    });
  }
  // ActionFormBody/SecretMintBody navigate via nav.navigate after submit or
  // cancel even when embedded, which would pull the user off the dashboard.
  if (isNavigatingForm(target)) {
    throw bootRuleError(DASHBOARD_RULES.embeddedFormNavigates, {
      message:
        `${context} embeds "${targetQn}", which sets redirect/cancelTarget — an embedded form would ` +
        `navigate away from the dashboard on submit or cancel. Embed a screen without redirect and ` +
        `with cancelTarget: false (or omitted).`,
    });
  }
  return target;
}

function isNavigatingForm(screen: ScreenDefinition): boolean {
  if (screen.type !== "actionForm" && screen.type !== "secretMint") return false;
  const hasCancelTarget = screen.cancelTarget !== undefined && screen.cancelTarget !== false;
  // A form that opens the record it just created (`idFrom`) is meant to leave the dashboard.
  const opensCreated = typeof screen.redirect === "object" && screen.redirect.idFrom !== undefined;
  return (screen.redirect !== undefined && !opensCreated) || hasCancelTarget;
}

export function validateDashboardScreenPanel(
  featureName: string,
  screenId: string,
  panel: DashboardScreenPanel,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  hostHasRecord: boolean | undefined,
): void {
  const context = `${screenPlace(featureName, screenId)} (dashboard) screen-panel "${panel.id}"`;
  const host = { context, featureName, featureMap, hasRecord: hostHasRecord };
  validateEmbeddableScreenRef(host, "screen", panel.screen);
  validateDashboardPanelVisibleWhen(context, panel.visibleWhen);
  // skip: no fallback declared, nothing more to validate
  if (panel.fallback === undefined) return;
  if (panel.visibleWhen === undefined) {
    throw bootRuleError(DASHBOARD_RULES.panelFallbackWithoutVisibleWhen, {
      message: `${context} declares fallback without visibleWhen. Add visibleWhen or remove fallback.`,
    });
  }
  const target = validateEmbeddableScreenRef(host, "fallback", panel.fallback);
  // A gated fallback could hide in turn; the tile would show nothing where it promised a stand-in.
  if (target.visibleWhen !== undefined) {
    throw bootRuleError(DASHBOARD_RULES.panelFallbackGated, {
      message: `${context} fallback "${panel.fallback}" has its own visibleWhen; a fallback must always render.`,
    });
  }
}
