import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { StatusBadgeProps } from "../../index.ts";
import { StatusBadge } from "../widgets/status-badge.tsx";
import { CellEditorSelect } from "./data-table/cell-editor-select.tsx";

export function DefaultStatusBadge({ value, tone, testId, editor }: StatusBadgeProps): ReactNode {
  if (editor === undefined) {
    return (
      <StatusBadge tone={tone ?? "muted"} testId={testId}>
        {value}
      </StatusBadge>
    );
  }
  return (
    <span className="relative inline-flex rounded-full focus-within:ring-2 focus-within:ring-ring">
      <StatusBadge tone={tone ?? "muted"} testId={testId}>
        {value === "" ? editor.placeholder : value}
        <ChevronDown className="ml-1 size-3" aria-hidden="true" />
      </StatusBadge>
      {/* The invisible native select keeps keyboard, screen-reader and phone pickers. */}
      <CellEditorSelect
        editor={editor}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
  );
}
