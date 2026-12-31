import { type PointerEvent, useEffect, useRef, useState } from "react";
import { useKeyDown } from "../hooks/use-key-down.ts";

// A swipe over the plot (scrolling the page or the chart) must not open the card.
const TAP_MAX_MOVEMENT_PX = 8;

/** Hover with a mouse, tap with touch or pen; a tap outside or Escape closes. */
export function useChartTooltip<Key>(
  keys: readonly Key[],
  keyAtFraction: (fraction: number) => Key | undefined,
) {
  const [selectedKey, setSelectedKey] = useState<Key | null>(null);
  // A key the data no longer holds closes the card instead of retargeting it.
  const activeKey = selectedKey !== null && keys.includes(selectedKey) ? selectedKey : undefined;
  const plotRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ readonly x: number; readonly y: number } | null>(null);

  const isOpen = activeKey !== undefined;
  useEffect(() => {
    // skip: no tooltip card open, nothing to dismiss
    if (!isOpen) return;
    const closeOnOutsidePointerDown = (event: globalThis.PointerEvent): void => {
      const plot = plotRef.current;
      // skip: pointer landed inside the plot, taps there select a key instead
      if (plot !== null && event.target instanceof Node && plot.contains(event.target)) return;
      setSelectedKey(null);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointerDown);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointerDown);
    };
  }, [isOpen]);

  useKeyDown(
    (event) => {
      if (event.key === "Escape") setSelectedKey(null);
    },
    { enabled: isOpen },
  );

  const keyUnderPointer = (event: PointerEvent<HTMLDivElement>): Key | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = rect.width === 0 ? 0 : (event.clientX - rect.left) / rect.width;
    return keyAtFraction(Math.max(0, Math.min(1, fraction))) ?? null;
  };

  return {
    activeKey,
    plotProps: {
      ref: plotRef,
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "mouse") setSelectedKey(keyUnderPointer(event));
      },
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "mouse") setSelectedKey(null);
      },
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "mouse") return;
        touchStartRef.current = { x: event.clientX, y: event.clientY };
      },
      onPointerCancel: () => {
        touchStartRef.current = null;
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (event.pointerType === "mouse" || start === null) return;
        const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (moved >= TAP_MAX_MOVEMENT_PX) return;
        const next = keyUnderPointer(event);
        setSelectedKey((current) => (current === next ? null : next));
      },
    },
  };
}

export type ChartTooltipPlotProps = ReturnType<typeof useChartTooltip>["plotProps"];
