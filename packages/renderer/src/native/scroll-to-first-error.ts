import { type RefObject, useContext, useEffect, useMemo, useRef } from "react";
import type { HostInstance, ScrollViewInstance } from "react-native";
import { type ErrorFieldRegistry, ErrorFieldRegistryContext } from "./field-context.ts";

const TOP_MARGIN = 8;

type VerticalFrame = { readonly top: number; readonly bottom: number };

function offsetWithin(field: HostInstance, container: HostInstance): Promise<number | undefined> {
  return new Promise((resolve) => {
    field.measureLayout(
      container,
      (_left, top) => resolve(top),
      () => resolve(undefined),
    );
  });
}

function frameInWindow(node: HostInstance): Promise<VerticalFrame> {
  return new Promise((resolve) => {
    node.measureInWindow((_x, y, _width, height) => resolve({ top: y, bottom: y + height }));
  });
}

async function isFullyShown(field: HostInstance, scroll: ScrollViewInstance): Promise<boolean> {
  const [fieldFrame, scrollFrame] = await Promise.all([
    frameInWindow(field),
    frameInWindow(scroll),
  ]);
  return fieldFrame.top >= scrollFrame.top && fieldFrame.bottom <= scrollFrame.bottom;
}

async function scrollToHighestField(
  scroll: ScrollViewInstance,
  fields: ReadonlyMap<string, RefObject<HostInstance | null>>,
): Promise<void> {
  const container = scroll.getInnerViewRef();
  if (container === null || container === undefined) return;
  const measured = [...fields.values()].map(async (ref) => {
    const node = ref.current;
    if (node === null) return undefined;
    const top = await offsetWithin(node, container);
    return top === undefined ? undefined : { node, top };
  });
  const placed = (await Promise.all(measured)).filter((entry) => entry !== undefined);
  const [highest] = [...placed].sort((a, b) => a.top - b.top);
  if (highest === undefined) return;
  // A field already in view stays where it is: moving it only makes the form jump under the finger.
  if (await isFullyShown(highest.node, scroll)) return;
  scroll.scrollTo({ y: Math.max(0, highest.top - TOP_MARGIN), animated: true });
}

/** Registers a field with an error, or an error banner, as a target of the form's scroll. */
export function useErrorRegistration(
  id: string,
  hasError: boolean,
): RefObject<HostInstance | null> {
  const ref = useRef<HostInstance | null>(null);
  const registry = useContext(ErrorFieldRegistryContext);
  useEffect(() => {
    if (!hasError || registry === undefined) return;
    registry.add(id, ref);
    return () => registry.remove(id);
  }, [id, hasError, registry]);
  return ref;
}

/** Scrolls the form to its first field with an error or error banner each time the host bumps `focusKey`, unless that one is already in view. */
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
