// Delegates keyboard nav + ARIA (role=tablist/tab) to Radix instead of hand-rolling it.

import { type ReactNode, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type { TabsProps } from "../../index.ts";
import { InsideScreenFormColumnContext } from "../../inside-screen-form-column-context.ts";
import { cn } from "../lib/cn.ts";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs.tsx";
import { StatusBadge } from "../widgets/status-badge.tsx";

// The vendored ring/outline is neutralised and redrawn on a rounded ::before; the same ::before is the
// hover wash. The ring is ring-inset because the overflow-x-auto scroller clips an outer box-shadow at
// the first and last tab. -z-10 inside an isolated trigger keeps it behind icon, label and count.
// pb-0.5 keeps the label where the former border-b-2 put it. transition-colors replaces the vendored
// transition-all, which animated font-weight and let the indicator measure the pre-bold width.
// A transparent solid 2px outline is what forced-colors mode paints, where box-shadow rings vanish; it is
// spelled out as width + style + colour so twMerge drops the vendored outline-1 and outline-ring instead of
// leaving outline-1 to reset the style that outline-hidden sets to none.
// Radix focuses the trigger from script on mousedown, which Chromium counts as :focus-visible, so a
// mouse click would leave the keyboard ring behind; data-pointer-focus lives from mousedown to blur.
const TAB_TRIGGER_CLASS =
  "isolate h-full shrink-0 flex-none whitespace-nowrap rounded-none border-0 focus-visible:border-transparent bg-transparent px-0 pt-0 pb-0.5 text-sm font-medium text-foreground-secondary transition-colors after:hidden hover:text-foreground focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-transparent focus-visible:-outline-offset-2 before:absolute before:inset-y-1.5 before:-z-10 before:rounded-md before:transition-colors before:duration-150 hover:before:bg-foreground/[0.07] dark:hover:before:bg-foreground/[0.10] focus-visible:before:ring-2 focus-visible:before:ring-inset focus-visible:before:ring-ring data-[pointer-focus]:focus-visible:before:ring-0 data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground dark:text-foreground-secondary dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-foreground";

// Strip inset and tab spacing per appearance. The muted looks pad each tab instead of the strip, so a
// tab's hover and underline span its label plus 10px; "filter" insets the strip so its first label
// lines up with a list pane's search field, "plain" sits flush with the content it switches.
// Pill tabs have no padding of their own on desktop, so the hover/focus ::before overhangs the label by
// 6px (-inset-x-1.5). It must not grow: the scroller inset is 6px and clips anything beyond it at the
// first and last tab, and the base gap is 8px. On the phone the trigger has its own px-2.5, so the
// wash stays flush there.
const STRIP_SPACING = {
  pill: {
    scroller: "px-1.5 @lg:px-6 max-sm:px-0",
    list: "h-11 gap-2 @lg:gap-6 max-sm:gap-0.5",
    // Phone viewport, not pane width: four counted tabs must still fit a 400px pane on a desktop.
    trigger: "before:-inset-x-1.5 max-sm:before:inset-x-0 max-sm:px-2.5 max-sm:text-[13px]",
  },
  plain: { scroller: "px-0", list: "h-10 gap-1", trigger: "before:inset-x-0 px-2.5 font-normal" },
  filter: {
    scroller: "px-1.5",
    list: "h-10 gap-0",
    trigger: "before:inset-x-0 px-2.5 font-normal",
  },
} as const;

// The screen-form column already insets its children, so the first label sits on the column edge like the cards below.
const PILL_SPACING_IN_FORM_COLUMN = { ...STRIP_SPACING.pill, scroller: "px-0" } as const;

// A single fade-width both edges share — mask-image needs the same offset
// on each side or the gradient reads as lopsided.
const EDGE_FADE_PX = 24;

function edgeFadeMaskImage(start: boolean, end: boolean): string | undefined {
  if (start && end) {
    return `linear-gradient(to right, transparent, black ${EDGE_FADE_PX}px, black calc(100% - ${EDGE_FADE_PX}px), transparent)`;
  }
  if (start) return `linear-gradient(to right, transparent, black ${EDGE_FADE_PX}px)`;
  if (end) return `linear-gradient(to left, transparent, black ${EDGE_FADE_PX}px)`;
  return undefined;
}

function scrollActiveTabIntoView(scroller: HTMLElement): void {
  // Radix marks the active trigger via aria-selected — reading it back
  // through the DOM avoids threading a ref through the vendored
  // TabsTrigger wrapper for every item.
  const trigger = scroller.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (trigger === null) return;
  // The list is the positioned offsetParent (it hosts the indicator), so add its inset in the scroller.
  const list = trigger.offsetParent;
  const triggerStart =
    trigger.offsetLeft + (list instanceof HTMLElement && list !== scroller ? list.offsetLeft : 0);
  const triggerEnd = triggerStart + trigger.offsetWidth;
  // scrollIntoView would also scroll the page vertically to reveal the
  // trigger — setting scrollLeft directly touches only this strip.
  if (triggerStart < scroller.scrollLeft) {
    scroller.scrollLeft = triggerStart;
  } else if (triggerEnd > scroller.scrollLeft + scroller.clientWidth) {
    scroller.scrollLeft = triggerEnd - scroller.clientWidth;
  }
}

// Full trigger width, like the border-b-2 it replaces. Width 0 means the strip is not laid out
// (display:none ancestor), which counts as no measurement.
function measureActiveTab(list: HTMLElement): { left: number; width: number } | null {
  const trigger = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (trigger === null || trigger.offsetWidth === 0) return null;
  return { left: trigger.offsetLeft, width: trigger.offsetWidth };
}

export function DefaultTabs({
  items,
  activeId,
  onSelect,
  appearance = "pill",
  testId,
}: TabsProps): ReactNode {
  const insideScreenFormColumn = useContext(InsideScreenFormColumnContext);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Two primitive booleans instead of one object: setState with a fresh
  // object on every measurement would always change reference and force
  // another render — with the unconditional-per-render effect below that
  // would loop forever. Primitive setState lets React bail out once the
  // value stops changing.
  const [scrollStart, setScrollStart] = useState(false);
  const [scrollEnd, setScrollEnd] = useState(false);

  const [indicatorLeft, setIndicatorLeft] = useState(0);
  const [indicatorWidth, setIndicatorWidth] = useState(0);
  const [indicatorVisible, setIndicatorVisible] = useState(false);
  const [indicatorAnimated, setIndicatorAnimated] = useState(false);
  const lastIndicatorRef = useRef<{ left: number; width: number } | null>(null);
  const lastMeasuredActiveIdRef = useRef<string | null>(null);
  const isPill = appearance === "pill";

  // Only the activeId effect passes an id and may glide, and only with a valid earlier measurement
  // and a changed id. Resize, count loads and re-showing a hidden strip reposition instantly.
  const measureIndicator = useCallback((changedToId: string | null) => {
    const list = scrollerRef.current?.firstElementChild;
    const measured = list instanceof HTMLElement ? measureActiveTab(list) : null;
    const last = lastIndicatorRef.current;
    let glide = false;
    if (changedToId !== null) {
      // Recorded even when the measurement is invalid, so a later valid one never glides from nothing.
      glide = measured !== null && last !== null && lastMeasuredActiveIdRef.current !== changedToId;
      lastMeasuredActiveIdRef.current = changedToId;
    }
    if (measured === null) {
      lastIndicatorRef.current = null;
      setIndicatorVisible(false);
      setIndicatorAnimated(false);
      return;
    }
    if (glide) {
      setIndicatorAnimated(true);
    } else if (last === null || last.left !== measured.left || last.width !== measured.width) {
      // An unchanged measurement keeps the flag: dropping the class mid-glide would cut it short.
      setIndicatorAnimated(false);
    }
    lastIndicatorRef.current = measured;
    setIndicatorLeft(measured.left);
    setIndicatorWidth(measured.width);
    setIndicatorVisible(true);
  }, []);

  const updateScrollEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (el === null) {
      setScrollStart(false);
      setScrollEnd(false);
      return;
    }
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    // 1px slack absorbs sub-pixel layout rounding that would otherwise leave
    // a fade permanently on for a strip that doesn't visually overflow.
    setScrollStart(el.scrollLeft > 1);
    setScrollEnd(el.scrollLeft < maxScrollLeft - 1);
  }, []);

  // Gated on [activeId] instead of running unconditionally: an unconditional
  // effect also re-ran this on every render, including the render triggered
  // by the scroll listener's own setScrollStart/End below — so scrolling the
  // strip by hand immediately snapped it back to the active tab, making it
  // impossible to reach any other tab by scrolling (fw#follow-up). Only a
  // mount, an actual activeId change or a resize (observer below) should
  // force the active tab back into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeId is the intended re-run trigger even though the DOM query below doesn't reference it directly; updateScrollEdges is a stable useCallback([]) ref and doesn't need to be listed.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el === null) return;
    scrollActiveTabIntoView(el);
    updateScrollEdges();
    measureIndicator(activeId);
  }, [activeId]);

  // Edge-fade measurement stays independent of activeId: a changing item
  // count can change scrollWidth without activeId changing (e.g. a count
  // badge finishing a load), and this must not fight the scroll-to-active
  // effect above by re-running on every scroll-driven render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: items.length is the intended re-run trigger even though the effect body doesn't reference it directly.
  useLayoutEffect(() => {
    updateScrollEdges();
  }, [items.length, updateScrollEdges]);

  // Counts, labels or order can move the active tab without changing the list width, so the
  // ResizeObserver stays silent. No dependency list: the measurement only sets primitive state, which
  // bails out once the value is unchanged, and an unchanged measurement keeps a running glide.
  useLayoutEffect(() => {
    measureIndicator(null);
  });

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el === null) return;
    el.addEventListener("scroll", updateScrollEdges, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => el.removeEventListener("scroll", updateScrollEdges);
    }
    // Observes both the scroller and the list: a growing TabsList (e.g. a
    // count badge finishing a load) can change scrollWidth without the
    // scroller's own box ever resizing, and pushes the active tab out of view.
    const observer = new ResizeObserver(() => {
      scrollActiveTabIntoView(el);
      updateScrollEdges();
      measureIndicator(null);
    });
    observer.observe(el);
    const list = el.firstElementChild;
    if (list !== null) observer.observe(list);
    return () => {
      el.removeEventListener("scroll", updateScrollEdges);
      observer.disconnect();
    };
  }, [updateScrollEdges, measureIndicator]);

  const maskImage = edgeFadeMaskImage(scrollStart, scrollEnd);
  const spacing =
    insideScreenFormColumn && appearance === "pill"
      ? PILL_SPACING_IN_FORM_COLUMN
      : STRIP_SPACING[appearance];

  return (
    <Tabs
      value={activeId}
      onValueChange={onSelect}
      data-testid={testId}
      className="@container min-w-0"
    >
      {/* Below 32rem the record-page spacing (px-6, gap-6) pushes a few counted tabs out of a list pane. */}
      <div
        ref={scrollerRef}
        data-scroll-start={scrollStart ? "" : undefined}
        data-scroll-end={scrollEnd ? "" : undefined}
        className={cn(
          "relative min-w-0 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          spacing.scroller,
        )}
        style={maskImage !== undefined ? { maskImage, WebkitMaskImage: maskImage } : undefined}
      >
        <TabsList variant="line" className={cn("relative p-0", spacing.list)}>
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-primary",
              indicatorVisible ? "opacity-100" : "opacity-0",
              indicatorAnimated &&
                "transition-[transform,width] duration-300 ease-out motion-reduce:transition-none",
            )}
            style={{ transform: `translateX(${indicatorLeft}px)`, width: indicatorWidth }}
          />
          {items.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className={cn(TAB_TRIGGER_CLASS, spacing.trigger)}
              // The strip renders no TabsContent (the caller mounts the panel), so Radix's
              // auto aria-controls would point at a panel id that never exists.
              aria-controls={undefined}
              onMouseDown={(event) => {
                // Same condition as Radix's mousedown focus; other presses never focus, so no blur would clear it.
                if (event.button === 0 && !event.ctrlKey)
                  event.currentTarget.setAttribute("data-pointer-focus", "");
              }}
              onBlur={(event) => event.currentTarget.removeAttribute("data-pointer-focus")}
              data-testid={testId !== undefined ? `${testId}-${item.id}` : undefined}
            >
              {item.icon !== undefined && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-flex shrink-0",
                    // The trigger's own gap already spaces icon, label and count in the muted looks.
                    isPill ? "mr-1.5 [&>svg]:size-4" : "[&>svg]:size-3.5",
                  )}
                >
                  {item.icon}
                </span>
              )}
              {item.label}
              {item.detail !== undefined && (
                <span
                  className={cn("text-xs font-normal text-muted-foreground", isPill && "ml-1.5")}
                  data-testid={testId !== undefined ? `${testId}-${item.id}-detail` : undefined}
                >
                  {item.detail}
                </span>
              )}
              {item.count !== undefined && (
                <span
                  className={cn(
                    !isPill
                      ? "text-xs font-normal text-muted-foreground tabular-nums"
                      : [
                          "ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-[5px] text-xs font-medium",
                          item.id === activeId
                            ? "bg-primary/10 text-foreground"
                            : "bg-status-neutral-surface text-foreground-secondary",
                        ],
                  )}
                  data-testid={testId !== undefined ? `${testId}-${item.id}-count` : undefined}
                >
                  {item.count}
                </span>
              )}
              {item.badge !== undefined && (
                <StatusBadge
                  tone="accent"
                  dot={false}
                  className="ml-1.5"
                  testId={testId !== undefined ? `${testId}-${item.id}-badge` : undefined}
                >
                  {item.badge}
                </StatusBadge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    </Tabs>
  );
}
