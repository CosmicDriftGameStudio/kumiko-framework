import { type RefObject, useLayoutEffect, useState } from "react";

/** Whether the clamped element hides part of its content. Expanded content never overflows its own
 *  box, so the last answer stays while `expanded`. */
export function useOverflows(ref: RefObject<HTMLElement | null>, expanded: boolean): boolean {
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || expanded) return undefined;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, expanded]);
  return overflows;
}
