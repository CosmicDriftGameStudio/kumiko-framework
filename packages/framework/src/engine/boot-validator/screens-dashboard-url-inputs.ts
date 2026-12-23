import { DASHBOARD_MIN_REFRESH_SECONDS } from "@cosmicdrift/kumiko-types/screen";
import type {
  DashboardFilterDefinition,
  DashboardRecordBinding,
  DashboardRefresh,
  DashboardScreenDefinition,
  DashboardTimeRangeDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

// record / actions / refresh hang together: actions and a field-driven refresh
// read the record row, and the record id travels in the URL next to the
// filter and time-range values.
export function validateDashboardRecordBinding(
  site: ScreenSite<"dashboard">,
  screen: DashboardScreenDefinition,
): void {
  const { where } = site;
  const { record, refresh } = screen;
  if (record === undefined) {
    if (screen.actions !== undefined) {
      throw bootRuleError(DASHBOARD_RULES.actionsWithoutRecord, {
        message:
          `${where} declares actions without a record — the actions run on the bound record. ` +
          `Add record: { param } or remove actions.`,
      });
    }
  } else {
    validateDashboardRecordShape(where, record, [screen.filter?.id, screen.timeRange?.id]);
  }
  // skip: no refresh declared, nothing to validate
  if (refresh === undefined) return;
  validateDashboardRefresh(where, refresh, record);
}

function validateDashboardRecordShape(
  where: string,
  record: DashboardRecordBinding,
  otherUrlParamIds: readonly (string | undefined)[],
): void {
  if (typeof record.param !== "string" || record.param.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.recordParamEmpty, {
      message: `${where} record.param is empty. Name the URL search param carrying the id.`,
    });
  }
  if (record.payloadKey !== undefined && record.payloadKey.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.recordPayloadKeyEmpty, {
      message: `${where} record.payloadKey is empty. Omit it to reuse record.param as the payload key.`,
    });
  }
  if (record.query !== undefined && record.query.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.recordQueryEmpty, {
      message: `${where} record.query is empty. Set a registered query name or omit it.`,
    });
  }
  if (record.titleField !== undefined && isTitleFieldUnusable(record)) {
    throw bootRuleError(DASHBOARD_RULES.recordTitleFieldUnusable, {
      message:
        `${where} record.titleField needs record.query and a field name — the title is read ` +
        `from the record row.`,
    });
  }
  const payloadKey = record.payloadKey ?? record.param;
  for (const other of otherUrlParamIds) {
    const collides = other === record.param || other === payloadKey;
    if (other !== undefined && collides) {
      throw bootRuleError(DASHBOARD_RULES.recordParamCollision, {
        message:
          `${where} record.param/payloadKey "${other}" collides with the filter or timeRange id — ` +
          `all of them live in the URL search params and panel payloads. Use a different name.`,
      });
    }
  }
}

function isTitleFieldUnusable(record: DashboardRecordBinding): boolean {
  return record.query === undefined || record.titleField === "";
}

function validateDashboardRefresh(
  where: string,
  refresh: DashboardRefresh,
  record: DashboardRecordBinding | undefined,
): void {
  if ("seconds" in refresh && "field" in refresh) {
    throw bootRuleError(DASHBOARD_RULES.refreshSecondsAndField, {
      message: `${where} refresh sets both seconds and field — set exactly one.`,
    });
  }
  if ("seconds" in refresh) {
    if (!isRefreshSecondsAllowed(refresh.seconds)) {
      throw bootRuleError(DASHBOARD_RULES.refreshSecondsTooShort, {
        message:
          `${where} refresh.seconds "${String(refresh.seconds)}" must be a number of at least ` +
          `${DASHBOARD_MIN_REFRESH_SECONDS} — shorter intervals would hammer every panel query.`,
      });
    }
    // skip: seconds validated, field rules below do not apply
    return;
  }
  if (refresh.field.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.refreshFieldEmpty, {
      message: `${where} refresh.field is empty. Name the record field holding the seconds.`,
    });
  }
  if (record?.query === undefined) {
    throw bootRuleError(DASHBOARD_RULES.refreshFieldWithoutRecordQuery, {
      message:
        `${where} refresh.field "${refresh.field}" needs record.query to read the seconds from. ` +
        `Add record: { param, query } or use refresh: { seconds }.`,
    });
  }
}

function isRefreshSecondsAllowed(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds >= DASHBOARD_MIN_REFRESH_SECONDS;
}

export function validateDashboardTimeRange(
  site: ScreenSite<"dashboard">,
  timeRange: DashboardTimeRangeDefinition,
  filterId: string | undefined,
): void {
  const prefix = `${site.where} timeRange`;
  if (timeRange.id.length === 0)
    throw bootRuleError(DASHBOARD_RULES.timeRangeIdEmpty, {
      message: `${prefix} has an empty id. Set a non-empty id.`,
    });
  if (timeRange.id === filterId) {
    throw bootRuleError(DASHBOARD_RULES.timeRangeIdCollidesFilter, {
      message: `${prefix} id "${timeRange.id}" collides with the filter id — both live in the URL search params. Use an id different from the filter id.`,
    });
  }
  validateTimeRangeOptions(prefix, timeRange);
}

function validateTimeRangeOptions(prefix: string, timeRange: DashboardTimeRangeDefinition): void {
  if (timeRange.options.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.timeRangeOptionsEmpty, {
      message: `${prefix}.options is empty — declare at least one option.`,
    });
  }
  const values = new Set<string>();
  for (const option of timeRange.options) {
    if (option.value.length === 0 || option.label.length === 0) {
      throw bootRuleError(DASHBOARD_RULES.timeRangeOptionIncomplete, {
        message: `${prefix} option needs a non-empty value and label. Give every option both.`,
      });
    }
    if (values.has(option.value)) {
      throw bootRuleError(DASHBOARD_RULES.timeRangeOptionDuplicate, {
        message: `${prefix}.options has duplicate value "${option.value}". Use each option value once.`,
      });
    }
    values.add(option.value);
  }
  if (!values.has(timeRange.default)) {
    throw bootRuleError(DASHBOARD_RULES.timeRangeDefaultUnknown, {
      message: `${prefix}.default "${timeRange.default}" is not among the options (${[
        ...values,
      ].join(", ")}). Set default to one of the options.`,
    });
  }
}

export function validateDashboardFilterDefinition(
  site: ScreenSite<"dashboard">,
  filter: DashboardFilterDefinition,
): void {
  const where = `${site.where} filter`;
  if (filter.id.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.filterIdEmpty, {
      message: `${where} has an empty id. Set a non-empty id.`,
    });
  }
  if (filter.label.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.filterLabelEmpty, {
      message: `${where} has an empty label. Set a non-empty label.`,
    });
  }
  const hasOptions = filter.options !== undefined;
  const hasOptionsQuery = filter.optionsQuery !== undefined;
  if (hasOptions === hasOptionsQuery) {
    throw bootRuleError(DASHBOARD_RULES.filterOptionsXor, {
      message: `${where} must set exactly one of options/optionsQuery.`,
    });
  }
  if (hasOptions && (filter.options?.length ?? 0) === 0) {
    throw bootRuleError(DASHBOARD_RULES.filterOptionsEmpty, {
      message: `${where}.options is empty — declare at least one option or use optionsQuery instead.`,
    });
  }
  if (hasOptionsQuery && filter.optionsQuery?.length === 0) {
    throw bootRuleError(DASHBOARD_RULES.filterOptionsQueryEmpty, {
      message: `${where}.optionsQuery is empty. Set optionsQuery to a query name or remove it.`,
    });
  }
}
