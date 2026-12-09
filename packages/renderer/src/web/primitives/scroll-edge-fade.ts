import { type RefObject, useCallback, useLayoutEffect, useState } from "react";

export type ScrollEdgeFadeAxis = "x" | "y";

export type ScrollEdgeFade = {
  readonly maskImage: string | undefined;
  readonly scrollStart: boolean;
  readonly scrollEnd: boolean;
  readonly update: () => void;
};

// A single fade-width both edges share — mask-image needs the same offset
// on each side or the gradient reads as lopsided.
const EDGE_FADE_PX = 24;

// 1px slack absorbs sub-pixel layout rounding that would otherwise leave a fade
// permanently on for a container that doesn't visually overflow.
const EDGE_SLACK_PX = 1;

export function edgeFadeMaskImage(
  axis: ScrollEdgeFadeAxis,
  start: boolean,
  end: boolean,
): string | undefined {
  const towardEnd = axis === "x" ? "right" : "bottom";
  const towardStart = axis === "x" ? "left" : "top";
  if (start && end) {
    return `linear-gradient(to ${towardEnd}, transparent, black ${EDGE_FADE_PX}px, black calc(100% - ${EDGE_FADE_PX}px), transparent)`;
  }
  if (start) return `linear-gradient(to ${towardEnd}, transparent, black ${EDGE_FADE_PX}px)`;
  if (end) return `linear-gradient(to ${towardStart}, transparent, black ${EDGE_FADE_PX}px)`;
  return undefined;
}

export function scrollEdgesOf(
  el: HTMLElement,
  axis: ScrollEdgeFadeAxis,
): { readonly start: boolean; readonly end: boolean } {
  const position = axis === "x" ? el.scrollLeft : el.scrollTop;
  const size = axis === "x" ? el.clientWidth : el.clientHeight;
  const scrollSize = axis === "x" ? el.scrollWidth : el.scrollHeight;
  return {
    start: position > EDGE_SLACK_PX,
    end: position < scrollSize - size - EDGE_SLACK_PX,
  };
}

// Fades only the edge that currently hides content: none without overflow, none at the end once scrolled there.
export function useScrollEdgeFade(
  ref: RefObject<HTMLElement | null>,
  axis: ScrollEdgeFadeAxis,
): ScrollEdgeFade {
  // Two primitive booleans instead of one object: a fresh object on every measurement would
  // always change reference and force another render.
  const [scrollStart, setScrollStart] = useState(false);
  const [scrollEnd, setScrollEnd] = useState(false);

  const update = useCallback(() => {
    const el = ref.current;
    if (el === null) {
      setScrollStart(false);
      setScrollEnd(false);
      return;
    }
    const { start, end } = scrollEdgesOf(el, axis);
    setScrollStart(start);
    setScrollEnd(end);
  }, [ref, axis]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => el.removeEventListener("scroll", update);
    }
    // Children are observed too: they can grow past the container's own box without the
    // container itself ever resizing; added or removed children are picked up via the mutation observer.
    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(el);
    const observeChildren = () => {
      for (const child of Array.from(el.children)) resizeObserver.observe(child);
    };
    observeChildren();
    const childObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver((records) => {
            for (const record of records) {
              for (const removed of Array.from(record.removedNodes)) {
                if (removed instanceof Element) resizeObserver.unobserve(removed);
              }
            }
            observeChildren();
            update();
          });
    childObserver?.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", update);
      resizeObserver.disconnect();
      childObserver?.disconnect();
    };
  }, [ref, update]);

  return {
    maskImage: edgeFadeMaskImage(axis, scrollStart, scrollEnd),
    scrollStart,
    scrollEnd,
    update,
  };
}
