import { type RefObject, useEffect, useMemo, useRef } from "react";
import type { HostInstance, ScrollViewInstance } from "react-native";
import type { ErrorFieldRegistry } from "./field-context.ts";

const TOP_MARGIN = 8;

function offsetWithin(field: HostInstance, container: HostInstance): Promise<number | undefined> {
  return new Promise((resolve) => {
    field.measureLayout(
      container,
      (_left, top) => resolve(top),
      () => resolve(undefined),
    );
  });
}

async function scrollToHighestField(
  scroll: ScrollViewInstance,
  fields: ReadonlyMap<string, RefObject<HostInstance | null>>,
): Promise<void> {
  const container = scroll.getInnerViewRef();
  if (container === null || container === undefined) return;
  const measured = [...fields.values()].map((ref) =>
    ref.current === null ? Promise.resolve(undefined) : offsetWithin(ref.current, container),
  );
  const offsets = (await Promise.all(measured)).filter((top) => top !== undefined);
  if (offsets.length === 0) return;
  scroll.scrollTo({ y: Math.max(0, Math.min(...offsets) - TOP_MARGIN), animated: true });
}

/** Scrolls the form to its first field with an error each time the host bumps `focusKey`. */
export function useScrollToFirstError(focusKey: number | undefined): {
  readonly scrollRef: RefObject<ScrollViewInstance | null>;
  readonly registry: ErrorFieldRegistry;
} {
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const fields = useRef(new Map<string, RefObject<HostInstance | null>>());
  const registry = useMemo<ErrorFieldRegistry>(
    () => ({
      add: (id, ref) => void fields.current.set(id, ref),
      remove: (id) => void fields.current.delete(id),
    }),
    [],
  );
  const seenKey = useRef(focusKey);
  useEffect(() => {
    if (focusKey === seenKey.current) return;
    seenKey.current = focusKey;
    if (scrollRef.current === null || fields.current.size === 0) return;
    void scrollToHighestField(scrollRef.current, fields.current);
  }, [focusKey]);
  return { scrollRef, registry };
}
