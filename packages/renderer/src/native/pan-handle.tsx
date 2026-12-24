import type { ComponentProps, ReactNode } from "react";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import type { NativeSystemControls } from "./system-controls.ts";

type DragHandleProps = ComponentProps<NonNullable<NativeSystemControls["DragHandle"]>>;

// Less than a scroll view waits for, so a finger on the handle drags the row instead of the list.
const DRAG_STARTS_AFTER = 3;

/** The drag handle of both bindings; the core never imports it, so it runs without the gesture library. */
export function PanHandle({ onStart, onMove, onEnd, children }: DragHandleProps): ReactNode {
  const pan = usePanGesture({
    disableReanimated: true,
    runOnJS: true,
    activeOffsetY: [-DRAG_STARTS_AFTER, DRAG_STARTS_AFTER],
    onActivate: onStart,
    onUpdate: (event) => onMove(event.translationY),
    onDeactivate: (event) => onEnd(event.canceled),
  });
  return <GestureDetector gesture={pan}>{children}</GestureDetector>;
}
