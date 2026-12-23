import { type RefObject, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import {
  type HostInstance,
  Keyboard,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from "react-native";
import {
  type ErrorFieldRegistry,
  ErrorFieldRegistryContext,
  type ErrorTargetKind,
} from "./field-context.ts";
import { KeyboardRoomContext } from "./keyboard-room.tsx";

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

// Outside a shrinking window (a Modal, iOS) the keyboard lies over the form, so a target behind it still counts as shown, and
// scrolling alone cannot lift one at the end of the form above it.
async function dismissKeyboardOver(target: HostInstance): Promise<void> {
  const keyboardTop = Keyboard.isVisible() ? Keyboard.metrics()?.screenY : undefined;
  if (keyboardTop === undefined) return;
  const { bottom } = await frameInWindow(target);
  if (bottom > keyboardTop) Keyboard.dismiss();
}

async function scrollToHighest(
  scroll: ScrollViewInstance,
  targets: readonly RefObject<HostInstance | null>[],
  windowShrinksForKeyboard: boolean,
): Promise<void> {
  const container = scroll.getInnerViewRef();
  if (container === null || container === undefined) return;
  const measured = targets.map(async (ref) => {
    const node = ref.current;
    if (node === null) return undefined;
    const top = await offsetWithin(node, container);
    return top === undefined ? undefined : { node, top };
  });
  const placed = (await Promise.all(measured)).filter((entry) => entry !== undefined);
  const [highest] = [...placed].sort((a, b) => a.top - b.top);
  if (highest === undefined) return;
  if (!windowShrinksForKeyboard) await dismissKeyboardOver(highest.node);
  // A field already in view stays where it is: moving it only makes the form jump under the finger.
  if (await isFullyShown(highest.node, scroll)) return;
  scroll.scrollTo({ y: Math.max(0, highest.top - TOP_MARGIN), animated: true });
}

// The pinned banner takes its height from the form; moving the content by as much keeps the field just edited in view.
async function makeRoomForBanner(scroll: ScrollViewInstance, height: number): Promise<void> {
  const container = scroll.getInnerViewRef();
  if (container === null || container === undefined) return;
  const [content, visible] = await Promise.all([frameInWindow(container), frameInWindow(scroll)]);
  scroll.scrollTo({ y: visible.top - content.top + height, animated: false });
}

/** Registers a field with an error, or an error banner, as a target of the form's scroll. */
export function useErrorRegistration(
  id: string,
  hasError: boolean,
  kind: ErrorTargetKind = "field",
): RefObject<HostInstance | null> {
  const ref = useRef<HostInstance | null>(null);
  const registry = useContext(ErrorFieldRegistryContext);
  useEffect(() => {
    if (!hasError || registry === undefined) return;
    registry.add(id, ref, kind);
    return () => registry.remove(id);
  }, [id, hasError, kind, registry]);
  return ref;
}

/** Scrolls the form to its first field with an error or error banner each time the host bumps `focusKey`, unless that one is already in view.
 *  A form-wide banner that appears without a bump (a refused delete) is scrolled to past invalid fields. */
export function useScrollToFirstError(
  focusKey: number | undefined,
  hasErrorBanner: boolean,
): {
  readonly scrollRef: RefObject<ScrollViewInstance | null>;
  readonly registry: ErrorFieldRegistry;
  readonly onPinnedBannerLayout: (event: LayoutChangeEvent) => void;
} {
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const windowShrinksForKeyboard = useContext(KeyboardRoomContext);
  const targets = useRef(
    new Map<string, { ref: RefObject<HostInstance | null>; kind: ErrorTargetKind }>(),
  );
  const registry = useMemo<ErrorFieldRegistry>(
    () => ({
      add: (id, ref, kind) => void targets.current.set(id, { ref, kind }),
      remove: (id) => void targets.current.delete(id),
    }),
    [],
  );
  const jumpsToField = useRef(false);
  const bannerHeight = useRef(0);
  const seen = useRef({ focusKey, hasErrorBanner });
  useEffect(() => {
    const submitFailed = focusKey !== seen.current.focusKey;
    const bannerAppeared = hasErrorBanner && !seen.current.hasErrorBanner;
    seen.current = { focusKey, hasErrorBanner };
    if (!hasErrorBanner) bannerHeight.current = 0;
    if (!submitFailed && !bannerAppeared) return;
    const all = [...targets.current.values()];
    const fields = submitFailed ? all.filter((target) => target.kind === "field") : [];
    jumpsToField.current = fields.length > 0;
    const candidates =
      fields.length > 0 ? fields : all.filter((target) => target.kind === "banner");
    if (scrollRef.current === null || candidates.length === 0) return;
    void scrollToHighest(
      scrollRef.current,
      candidates.map((target) => target.ref),
      windowShrinksForKeyboard,
    );
  }, [focusKey, hasErrorBanner, windowShrinksForKeyboard]);
  // Layout events also come when the banner only moves (keyboard, rotation), so just its growth counts.
  const onPinnedBannerLayout = useCallback((event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    const growth = height - bannerHeight.current;
    bannerHeight.current = height;
    if (growth <= 0 || scrollRef.current === null || jumpsToField.current) return;
    void makeRoomForBanner(scrollRef.current, growth);
  }, []);
  return { scrollRef, registry, onPinnedBannerLayout };
}
