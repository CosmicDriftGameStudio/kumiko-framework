import { type ReactNode, useCallback } from "react";
import {
  DroppedToolbarActionContext,
  type DroppedToolbarActionKind,
} from "../app/dropped-toolbar-actions.ts";
import { useGapReporter } from "./placeholders.tsx";

// The shell registers no file saver, so these list actions are dropped; the gap names are read by capabilities.test.ts.
const GAP_NAME: Record<DroppedToolbarActionKind, string> = {
  export: "Toolbar export",
  download: "Toolbar download",
};

export function DroppedToolbarGaps({ children }: { readonly children: ReactNode }): ReactNode {
  const report = useGapReporter();
  const onDropped = useCallback(
    (kind: DroppedToolbarActionKind) => report(GAP_NAME[kind]),
    [report],
  );
  return <DroppedToolbarActionContext value={onDropped}>{children}</DroppedToolbarActionContext>;
}
