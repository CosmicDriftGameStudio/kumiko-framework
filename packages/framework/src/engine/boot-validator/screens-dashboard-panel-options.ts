import { NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  DashboardPanelSpan,
  DashboardPanelVisibility,
  DashboardValueFormat,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DASHBOARD_CHART_RULES } from "./screens-dashboard-chart-rules.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";

export type DashboardHostScreenKind = "dashboard" | "timeline";

export function validateDashboardPanelVisibleWhen(
  context: string,
  visibleWhen: DashboardPanelVisibility | undefined,
): void {
  if (visibleWhen?.query === "" || visibleWhen?.field === "") {
    throw bootRuleError(DASHBOARD_RULES.panelVisibleWhenIncomplete, {
      message: `${context} visibleWhen needs a non-empty query and field. Set both visibleWhen.query and visibleWhen.field.`,
    });
  }
}

const DASHBOARD_PANEL_SPANS: readonly unknown[] = [
  "half",
  "full",
  "third",
  "two-thirds",
] satisfies readonly DashboardPanelSpan[];

export function validateDashboardPanelSpan(
  panelWhere: string,
  { span }: { readonly id: string; readonly span?: unknown },
): void {
  if (span !== undefined && !DASHBOARD_PANEL_SPANS.includes(span)) {
    throw bootRuleError(DASHBOARD_RULES.panelSpanInvalid, {
      message: `${panelWhere} has span "${String(
        span,
      )}" — expected "half", "full", "third" or "two-thirds".`,
    });
  }
}

export function validateStatIconKey(panelWhere: string, iconKey: unknown): void {
  if (iconKey === undefined || isOneOf(NAV_ICON_KEYS, iconKey)) return;
  throw bootRuleError(DASHBOARD_RULES.statIconKeyInvalid, {
    message: `${panelWhere} has iconKey "${String(iconKey)}" — expected a key of NAV_ICON_KEYS.`,
  });
}

const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

const MAX_VALUE_FORMAT_FRACTION_DIGITS = 4;

export const STAT_VALUE_FORMATS = [
  "currency",
  "relativeTime",
] as const satisfies readonly DashboardValueFormat["kind"][];

export const CHART_VALUE_FORMATS = [
  "currency",
] as const satisfies readonly DashboardValueFormat["kind"][];

export function validateDashboardValueFormat(
  panelWhere: string,
  valueFormat: DashboardValueFormat | undefined,
  allowedKinds: readonly DashboardValueFormat["kind"][],
): void {
  // skip: valueFormat is optional, nothing to validate without it
  if (valueFormat === undefined) return;
  const where = `${panelWhere} valueFormat`;
  if (!allowedKinds.includes(valueFormat.kind)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.valueFormatKind, {
      message: `${where}.kind "${String(
        valueFormat.kind,
      )}" must be ${allowedKinds.map((kind) => `"${kind}"`).join(" or ")}.`,
    });
  }
  // skip: relativeTime carries no options
  if (valueFormat.kind === "relativeTime") return;
  if (!CURRENCY_CODE_RE.test(valueFormat.currency)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.valueFormatCurrency, {
      message: `${where}.currency "${String(
        valueFormat.currency,
      )}" must be a 3-letter uppercase ISO currency code.`,
    });
  }
  const digits = valueFormat.fractionDigits;
  if (digits !== undefined && !isAllowedFractionDigits(digits)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.valueFormatFractionDigits, {
      message: `${where}.fractionDigits "${String(
        digits,
      )}" must be an integer from 0 to ${MAX_VALUE_FORMAT_FRACTION_DIGITS}.`,
    });
  }
}

function isAllowedFractionDigits(digits: number): boolean {
  return Number.isInteger(digits) && digits >= 0 && digits <= MAX_VALUE_FORMAT_FRACTION_DIGITS;
}
