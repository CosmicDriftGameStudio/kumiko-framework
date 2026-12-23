import {
  DASHBOARD_CHART_LAST_BUCKET_LABELS,
  DASHBOARD_CHART_THRESHOLD_TONES,
  DASHBOARD_CHART_TONES,
} from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  DashboardChartKind,
  DashboardChartMarkerKind,
  DashboardChartPanel,
  DashboardChartRangeOption,
  DashboardChartRanges,
  DashboardChartSpec,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { DASHBOARD_CHART_RULES } from "./screens-dashboard-chart-rules.ts";
import {
  CHART_VALUE_FORMATS,
  validateDashboardValueFormat,
} from "./screens-dashboard-panel-options.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

export function validateDashboardChartDisplay(site: ScreenSite, panel: DashboardChartPanel): void {
  const { featureName, screenId } = site;
  const where = `${screenPlace(featureName, screenId)} (dashboard)`;
  validateDashboardValueFormat(
    `${where} panel "${panel.id}"`,
    panel.valueFormat,
    CHART_VALUE_FORMATS,
  );
  validateDashboardChartSpec(`${where} chart-panel "${panel.id}"`, panel);
}

export function validateDetailChartSection(
  site: ScreenSite,
  sectionLabel: string,
  spec: DashboardChartSpec,
): void {
  const { featureName, screenId } = site;
  const where = `${screenPlace(featureName, screenId)} (projectionDetail)`;
  validateDashboardValueFormat(
    // Says "(dashboard)" for a projectionDetail section too; the published error text is kept.
    `${screenPlace(featureName, screenId)} (dashboard) panel "${sectionLabel}"`,
    spec.valueFormat,
    CHART_VALUE_FORMATS,
  );
  validateDashboardChartSpec(`${where} chart section "${sectionLabel}"`, spec);
}

/** Option checks shared by the dashboard chart panel and the projectionDetail chart section. */
export function validateDashboardChartSpec(where: string, panel: DashboardChartSpec): void {
  validateChartScrollableAndUnit(where, panel);
  validateChartThresholds(where, panel);
  validateStackedAreaOnlyProps(where, panel);
  validateBarChartOptions(where, panel);
  validateStackedAreaEnumProps(where, panel);
  validateStackedAreaFlags(where, panel);
  validateFromTodayWindowReach(where, panel);
  validateChartColorsAndMarkers(where, panel);
  if (panel.ranges !== undefined)
    validateDashboardChartRanges(`${where} ranges`, panel.ranges, panel.chart);
}

function validateStackedAreaEnumProps(where: string, panel: DashboardChartSpec): void {
  validateStackedAreaEnumProp(where, "dateFormat", panel.dateFormat, ["day", "month"]);
  validateStackedAreaEnumProp(where, "initialWindow", panel.initialWindow, [
    "default-range",
    "from-today",
  ]);
  validateStackedAreaEnumProp(where, "markerLegend", panel.markerLegend, ["list", "legend"]);
}

function validateStackedAreaFlags(where: string, panel: DashboardChartSpec): void {
  const nonBooleanProp = (["brush", "legendTotals", "markerLabels"] as const).find(
    (prop) => panel[prop] !== undefined && typeof panel[prop] !== "boolean",
  );
  if (nonBooleanProp !== undefined) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartFlagNonBoolean, {
      message: `${where} has a non-boolean ${nonBooleanProp}. Use true or false.`,
    });
  }
}

function validateChartColorsAndMarkers(where: string, panel: DashboardChartSpec): void {
  for (const [key, color] of Object.entries(panel.seriesColors ?? {})) {
    if (typeof color !== "string" || color.trim() === "") {
      throw bootRuleError(DASHBOARD_CHART_RULES.chartColorInvalid, {
        message: `${where} seriesColors["${key}"] must be a non-empty CSS color.`,
      });
    }
  }
  for (const [kind, look] of Object.entries(panel.markerKinds ?? {})) {
    validateDashboardChartMarkerKind(`${where} markerKinds["${kind}"]`, look);
  }
}

function validateFromTodayWindowReach(where: string, panel: DashboardChartSpec): void {
  if (panel.initialWindow === "from-today" && panel.ranges === undefined && panel.brush !== true) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartFromTodayUnreachable, {
      message: `${where}.initialWindow "from-today" needs ranges or brush, otherwise data before today is unreachable.`,
    });
  }
}

function validateChartScrollableAndUnit(where: string, panel: DashboardChartSpec): void {
  if (panel.scrollable !== undefined && typeof panel.scrollable !== "boolean") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartFlagNonBoolean, {
      message: `${where} has a non-boolean scrollable. Use true or false.`,
    });
  }
  if (panel.scrollable === true && panel.chart !== "stacked-area") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartStackedAreaOnly, {
      message: `${where} sets scrollable on chart "${panel.chart}" — only "stacked-area" supports it. Remove scrollable or use chart "stacked-area".`,
    });
  }
  if (panel.unit !== undefined && panel.chart !== "timeseries") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartUnitTimeseriesOnly, {
      message: `${where} sets unit on chart "${panel.chart}" — only "timeseries" supports it. Remove unit or use chart "timeseries".`,
    });
  }
}

function validateChartYMax(where: string, panel: DashboardChartSpec): void {
  // skip: yMax is optional
  if (panel.yMax === undefined) return;
  if (panel.chart !== "timeseries" || !Number.isFinite(panel.yMax) || panel.yMax <= 0) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartYMaxInvalid, {
      message: `${where} sets yMax ${JSON.stringify(
        panel.yMax,
      )} on chart "${panel.chart}" — only "timeseries" supports it, with a finite value above 0. Remove yMax or fix it.`,
    });
  }
}

function validateChartThresholds(where: string, panel: DashboardChartSpec): void {
  validateChartYMax(where, panel);
  // skip: thresholds are optional
  if (panel.thresholds === undefined) return;
  if (panel.chart !== "timeseries") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartThresholdInvalid, {
      message: `${where} sets thresholds on chart "${panel.chart}" — only "timeseries" supports them. Remove thresholds or change the chart kind.`,
    });
  }
  for (const threshold of panel.thresholds) {
    const toneInvalid =
      threshold.tone !== undefined && !isOneOf(DASHBOARD_CHART_THRESHOLD_TONES, threshold.tone);
    if (!Number.isFinite(threshold.value) || toneInvalid) {
      throw bootRuleError(DASHBOARD_CHART_RULES.chartThresholdInvalid, {
        message: `${where} has an invalid threshold (${JSON.stringify(
          threshold,
        )}) — value must be a finite number and tone one of bad, warn, neutral.`,
      });
    }
  }
}

const BAR_ONLY_OPTIONS = [
  "barValueLabels",
  "highlightLast",
  "hideYAxis",
  "labelEveryBucket",
  "lastBucketLabel",
] as const;

const BAR_BOOLEAN_OPTIONS = [
  "barValueLabels",
  "highlightLast",
  "hideYAxis",
  "hideLegend",
  "labelEveryBucket",
] as const;

// In the order the misplaced options are listed in the error.
const CHARTS_PER_BAR_OPTION: readonly (readonly [
  keyof DashboardChartSpec,
  readonly DashboardChartKind[],
])[] = [
  ...BAR_ONLY_OPTIONS.map((option) => [option, ["stacked-bars"]] as const),
  ["hideLegend", ["stacked-bars", "segment-bars"]],
  ["layout", ["segment-bars"]],
  ["singleTone", ["segment-bars"]],
];

function misplacedBarOptions(panel: DashboardChartSpec): string[] {
  return CHARTS_PER_BAR_OPTION.filter(
    ([option, charts]) => panel[option] !== undefined && !charts.includes(panel.chart),
  ).map(([option]) => option);
}

function validateSingleTone(where: string, panel: DashboardChartSpec): void {
  if (panel.singleTone === undefined) return;
  if (panel.seriesTones !== undefined || panel.seriesColors !== undefined) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartSingleToneConflict, {
      message: `${where} sets singleTone together with seriesTones or seriesColors. Use singleTone alone, or name the keys with seriesTones/seriesColors.`,
    });
  }
  if (!isOneOf(DASHBOARD_CHART_TONES, panel.singleTone)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartBarOptionValueInvalid, {
      message: `${where} has an invalid singleTone. Use positive, negative, active or neutral.`,
    });
  }
}

function validateBarOptionValues(where: string, panel: DashboardChartSpec): void {
  const nonBoolean = BAR_BOOLEAN_OPTIONS.find(
    (prop) => panel[prop] !== undefined && typeof panel[prop] !== "boolean",
  );
  const invalidLabel =
    panel.lastBucketLabel !== undefined &&
    !isOneOf(DASHBOARD_CHART_LAST_BUCKET_LABELS, panel.lastBucketLabel);
  const invalidLayout = panel.layout !== undefined && panel.layout !== "rows";
  if (nonBoolean !== undefined || invalidLabel || invalidLayout) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartBarOptionValueInvalid, {
      message: `${where} has an invalid bar chart option (${nonBoolean ?? (invalidLabel ? "lastBucketLabel" : "layout")}). Use true or false, lastBucketLabel "today" or "date", layout "rows".`,
    });
  }
}

function validateBarChartOptions(where: string, panel: DashboardChartSpec): void {
  const misplaced = misplacedBarOptions(panel);
  validateSingleTone(where, panel);
  if (misplaced.length > 0) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartBarOptionKindMismatch, {
      message: `${where} sets ${misplaced.join(
        ", ",
      )} on chart "${panel.chart}" — the option belongs to another chart kind (see the option's doc). Remove it or change the chart kind.`,
    });
  }
  validateBarOptionValues(where, panel);
}

function validateStackedAreaEnumProp(
  where: string,
  prop: string,
  value: string | undefined,
  allowed: readonly string[],
): void {
  // skip: optional prop, nothing to validate when unset
  if (value === undefined) return;
  if (!allowed.includes(value)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartEnumPropInvalid, {
      message: `${where}.${prop} "${String(value)}" must be one of ${allowed.join(", ")}.`,
    });
  }
}

const STACKED_AREA_PROPS = [
  "markerKinds",
  "legendTotals",
  "ranges",
  "brush",
  "dateFormat",
  "initialWindow",
  "markerLegend",
  "markerLabels",
] as const;

// ranges is the one stacked-area prop that two other chart kinds support as well.
function isAllowedOutsideStackedArea(prop: string, chart: DashboardChartKind): boolean {
  const chartSupportsRanges = chart === "timeseries" || chart === "stacked-bars";
  return prop === "ranges" && chartSupportsRanges;
}

function validateStackedAreaOnlyProps(where: string, panel: DashboardChartSpec): void {
  // skip: stacked-area is the one chart kind that supports these props
  if (panel.chart === "stacked-area") return;
  const misplaced = STACKED_AREA_PROPS.filter(
    (prop) => panel[prop] !== undefined && !isAllowedOutsideStackedArea(prop, panel.chart),
  );
  if (misplaced.length > 0) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartStackedAreaOnly, {
      message: `${where} sets ${misplaced.join(
        ", ",
      )} on chart "${panel.chart}" — only "stacked-area" supports it. Remove these props or use chart "stacked-area".`,
    });
  }
}

function isBlankOrNotText(value: unknown): boolean {
  return typeof value !== "string" || value.trim() === "";
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function validateDashboardChartMarkerKind(where: string, look: DashboardChartMarkerKind): void {
  if (look.tone === undefined && look.color === undefined) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartMarkerLookMissing, {
      message: `${where} needs a tone or a color. Set tone or color.`,
    });
  }
  if (look.tone !== undefined && !isOneOf(DASHBOARD_CHART_TONES, look.tone)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartMarkerToneInvalid, {
      message: `${where}.tone "${String(
        look.tone,
      )}" is not one of ${DASHBOARD_CHART_TONES.join(", ")}.`,
    });
  }
  if (look.color !== undefined && isBlankOrNotText(look.color)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartColorInvalid, {
      message: `${where}.color must be a non-empty CSS color.`,
    });
  }
  if (look.label !== undefined && isBlankOrNotText(look.label)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartMarkerLabelInvalid, {
      message: `${where}.label must be a non-empty i18n key.`,
    });
  }
}

function validateRangeOptionWindowLength(
  where: string,
  option: DashboardChartRangeOption,
  chart: DashboardChartKind,
): void {
  if (option.months !== undefined && option.days !== undefined) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesMonthsAndDays, {
      message: `${where} option "${option.value}" sets both months and days. Set one of them.`,
    });
  }
  if (option.months !== undefined && chart === "timeseries") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesMonthsOnTimeseries, {
      message: `${where} option "${option.value}" sets months on a timeseries chart. Use days.`,
    });
  }
  if (option.days !== undefined && chart === "stacked-area") {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesDaysOnStackedArea, {
      message: `${where} option "${option.value}" sets days on a stacked-area chart. Use months.`,
    });
  }
  if (option.days !== undefined && !isPositiveInteger(option.days)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesDaysInvalid, {
      message: `${where} option "${option.value}" days "${String(
        option.days,
      )}" must be a positive integer.`,
    });
  }
}

function validateDashboardChartRanges(
  where: string,
  ranges: DashboardChartRanges,
  chart: DashboardChartKind,
): void {
  if (ranges.options.length === 0) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesOptionsEmpty, {
      message: `${where}.options is empty — declare at least one option.`,
    });
  }
  const values = new Set<string>();
  for (const option of ranges.options) {
    if (option.value.length === 0 || option.label.length === 0) {
      throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesOptionIncomplete, {
        message: `${where} option needs a non-empty value and label. Give every option both.`,
      });
    }
    if (values.has(option.value)) {
      throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesOptionDuplicate, {
        message: `${where}.options has duplicate value "${option.value}". Use each option value once.`,
      });
    }
    validateRangeOptionWindowLength(where, option, chart);
    if (option.months !== undefined && !isPositiveInteger(option.months)) {
      throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesMonthsInvalid, {
        message: `${where} option "${option.value}" months "${String(
          option.months,
        )}" must be a positive integer.`,
      });
    }
    values.add(option.value);
  }
  if (!values.has(ranges.default)) {
    throw bootRuleError(DASHBOARD_CHART_RULES.chartRangesDefaultUnknown, {
      message: `${where}.default "${ranges.default}" is not among the options (${[...values].join(
        ", ",
      )}). Set default to one of the options.`,
    });
  }
}
