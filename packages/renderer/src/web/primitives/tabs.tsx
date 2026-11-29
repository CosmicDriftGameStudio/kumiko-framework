// Delegates keyboard nav + ARIA (role=tablist/tab) to Radix instead of hand-rolling it.

import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { TabsProps } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs.tsx";
import { StatusBadge } from "../widgets/status-badge.tsx";

// The underline is a real border-b-2 (board) instead of the vendored ::after bar, so the
// vendored active/dark border resets are overridden with identical variant chains.
const TAB_TRIGGER_CLASS =
  "h-full shrink-0 flex-none whitespace-nowrap rounded-none border-0 border-b-2 border-transparent focus-visible:border-transparent bg-transparent px-0 py-0 text-sm font-medium text-foreground-secondary after:hidden hover:text-foreground data-[state=active]:border-primary data-[state=active]:focus-visible:border-primary data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground dark:text-foreground-secondary dark:data-[state=active]:border-primary dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-foreground dark:group-data-[variant=line]/tabs-list:data-[state=active]:border-primary";

// Strip inset and tab spacing per appearance. The muted looks pad each tab instead of the strip, so a
// tab's hover and underline span its label plus 10px; "filter" insets the strip so its first label
// lines up with a list pane's search field, "plain" sits flush with the content it switches.
const STRIP_SPACING = {
  pill: {
    scroller: "px-1.5 @lg:px-6 max-sm:px-0",
    list: "h-11 gap-2 @lg:gap-6 max-sm:gap-0.5",
    // Phone viewport, not pane width: four counted tabs must still fit a 400px pane on a desktop.
    trigger: "max-sm:px-2.5 max-sm:text-[13px]",
  },
  plain: { scroller: "px-0", list: "h-10 gap-1", trigger: "px-2.5 font-normal" },
  filter: { scroller: "px-1.5", list: "h-10 gap-0", trigger: "px-2.5 font-normal" },
} as const;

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
  const triggerStart = trigger.offsetLeft;
  const triggerEnd = triggerStart + trigger.offsetWidth;
  // scrollIntoView would also scroll the page vertically to reveal the
  // trigger — setting scrollLeft directly touches only this strip.
  if (triggerStart < scroller.scrollLeft) {
    scroller.scrollLeft = triggerStart;
  } else if (triggerEnd > scroller.scrollLeft + scroller.clientWidth) {
    scroller.scrollLeft = triggerEnd - scroller.clientWidth;
  }
}

export function DefaultTabs({
  items,
  activeId,
  onSelect,
  appearance = "pill",
  testId,
}: TabsProps): ReactNode {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Two primitive booleans instead of one object: setState with a fresh
  // object on every measurement would always change reference and force
  // another render — with the unconditional-per-render effect below that
  // would loop forever. Primitive setState lets React bail out once the
  // value stops changing.
  const [scrollStart, setScrollStart] = useState(false);
  const [scrollEnd, setScrollEnd] = useState(false);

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
  }, [activeId]);

  // Edge-fade measurement stays independent of activeId: a changing item
  // count can change scrollWidth without activeId changing (e.g. a count
  // badge finishing a load), and this must not fight the scroll-to-active
  // effect above by re-running on every scroll-driven render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: items.length is the intended re-run trigger even though the effect body doesn't reference it directly.
  useLayoutEffect(() => {
    updateScrollEdges();
  }, [items.length, updateScrollEdges]);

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
    });
    observer.observe(el);
    const list = el.firstElementChild;
    if (list !== null) observer.observe(list);
    return () => {
      el.removeEventListener("scroll", updateScrollEdges);
      observer.disconnect();
    };
  }, [updateScrollEdges]);

  const maskImage = edgeFadeMaskImage(scrollStart, scrollEnd);
  const spacing = STRIP_SPACING[appearance];
  const isPill = appearance === "pill";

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
        <TabsList variant="line" className={cn("p-0", spacing.list)}>
          {items.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className={cn(TAB_TRIGGER_CLASS, spacing.trigger)}
              // The strip renders no TabsContent (the caller mounts the panel), so Radix's
              // auto aria-controls would point at a panel id that never exists.
              aria-controls={undefined}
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
