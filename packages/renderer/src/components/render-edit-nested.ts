import type { ReactNode } from "react";
import type { FormValues } from "../headless/index.ts";
import type { RenderEdit } from "./render-edit.tsx";
import type { RenderEditProps } from "./render-edit-types.ts";

// A drawer or dialog inside a form renders a form again. Importing RenderEdit there would close a
// require cycle (Metro warns about it), so the form registers itself here when it loads.
let renderEdit: typeof RenderEdit | undefined;

export function registerRenderEdit(impl: typeof RenderEdit): void {
  renderEdit = impl;
}

export function NestedRenderEdit<TValues extends FormValues, TCtx = unknown>(
  props: RenderEditProps<TValues, TCtx>,
): ReactNode {
  if (renderEdit === undefined) throw new Error("RenderEdit has not been loaded");
  return renderEdit(props);
}
