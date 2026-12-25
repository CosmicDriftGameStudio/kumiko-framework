import { FloatingPanel } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

const WINDOW_WIDTH_PX = 420;
const WINDOW_HEIGHT_PX = 600;
const WINDOW_BOTTOM_PX = 24;
const WINDOW_RIGHT_PX = 24;

export type CompactWindowProps = {
  readonly title: ReactNode;
  readonly headerActions: ReactNode;
  readonly children: ReactNode;
  readonly testId: string;
  /** Distance from the viewport's right edge, so the window can sit over a screen's main column. */
  readonly anchorRightPx?: number;
};

/** Fixed window anchored at the bottom right: no drag handle, no resizing. Full screen on narrow viewports. */
export function CompactWindow({
  title,
  headerActions,
  children,
  testId,
  anchorRightPx = WINDOW_RIGHT_PX,
}: CompactWindowProps): ReactNode {
  return (
    <FloatingPanel
      title={title}
      headerActions={headerActions}
      placement={{
        mode: "fixed",
        rightPx: anchorRightPx,
        bottomPx: WINDOW_BOTTOM_PX,
        widthPx: WINDOW_WIDTH_PX,
        heightPx: WINDOW_HEIGHT_PX,
      }}
      bodyLayout="fill"
      surface="ai"
      testId={testId}
    >
      <div className="min-h-0 flex-1 overflow-hidden px-4">{children}</div>
    </FloatingPanel>
  );
}
