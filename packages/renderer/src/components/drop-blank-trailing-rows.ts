import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { isPresent } from "../app/form-schema.ts";
import { layoutEditFields } from "../app/layout-fields.ts";
import { type FormValues, structurallyEqual } from "../headless/index.ts";
import type { RenderEditEngineBase } from "./render-edit-render-model.ts";

type Derived = Extract<
  RenderEditEngineBase<FormValues, unknown>["props"]["entity"]["fields"][string],
  { type: "embedded" }
>["derived"];

// A computed cell holds a value the user never typed, so it does not make a row count.
function isBlankRow(row: unknown, derived: Derived): boolean {
  if (!isPlainObject(row)) return false;
  return Object.entries(row).every(([cell, value]) => {
    const computation = derived?.[cell];
    const computed =
      computation !== undefined &&
      (computation.when === undefined || evalFieldCondition(computation.when, row));
    return computed || !isPresent(value);
  });
}

// Tabbing out of the last cell appends a row; left empty it would fail the server's cell checks.
// Only lists the user edited are touched, so stored rows are never rewritten behind their back.
export function dropBlankTrailingRows<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
): void {
  const { controller } = engine.form;
  const { values, initial, changes } = controller.getSnapshot();
  const fixedRows = new Set(
    layoutEditFields(engine.props.screen)
      .filter((spec) => spec.embeddedList?.fixedRows === true)
      .map((spec) => spec.field),
  );
  const patch: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(engine.props.entity.fields)) {
    if (field.type !== "embedded" || field.multiple !== true) continue;
    const rows = values[name];
    if (!(name in changes) || fixedRows.has(name) || !Array.isArray(rows)) continue;
    let end = rows.length;
    while (end > 0 && isBlankRow(rows[end - 1], field.derived)) end--;
    if (end === rows.length) continue;
    const kept = rows.slice(0, end);
    patch[name] = structurallyEqual(kept, initial[name]) ? initial[name] : kept;
  }
  if (Object.keys(patch).length > 0) controller.setValues({ ...values, ...patch });
}
