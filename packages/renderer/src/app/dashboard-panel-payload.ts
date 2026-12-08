import type { DashboardPanelQueryOptions } from "@cosmicdrift/kumiko-framework/ui-types";

export type ScreenParams = {
  readonly filterParams: Readonly<Record<string, unknown>>;
  readonly rangeParams: Readonly<Record<string, unknown>>;
  /** `{ [payloadKey]: recordId }` of a record-bound dashboard, else empty. */
  readonly recordParams: Readonly<Record<string, unknown>>;
  /** Id read from `record.param`; set whenever the dashboard renders its panels. */
  readonly recordId?: string;
};

export function panelPayload(
  panel: DashboardPanelQueryOptions,
  screenParams: ScreenParams,
): Readonly<Record<string, unknown>> {
  return {
    ...(panel.ignoreScreenFilter === true ? {} : screenParams.filterParams),
    ...screenParams.rangeParams,
    ...screenParams.recordParams,
    ...panel.params,
  };
}

export type LabelParamFields = Readonly<Record<string, string>>;

// Maps each label placeholder to a top-level field of the query answer; non-scalar values stay empty.
export function labelParamsFrom(
  labelParams: LabelParamFields,
  data: Readonly<Record<string, unknown>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(labelParams).map(([param, field]) => {
      const value = data[field];
      return [param, typeof value === "string" || typeof value === "number" ? String(value) : ""];
    }),
  );
}
