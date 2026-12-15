import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

// styles.css pads <main> on phones while an element with this attribute is mounted, so the last
// content stays readable above the button; an app that draws its own fixed button sets it too.
export const FLOATING_ACTION_ATTRIBUTE = "data-floating-action";

/** A button fixed to the bottom right on phones (hidden from md up), above the bottom bar and the safe area. */
export function FloatingAction({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}): ReactNode {
  return (
    <div
      {...{ [FLOATING_ACTION_ATTRIBUTE]: "" }}
      className={cn(
        "fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 md:hidden",
        className,
      )}
    >
      {children}
    </div>
  );
}
