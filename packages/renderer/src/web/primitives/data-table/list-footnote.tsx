import type { ReactNode } from "react";
import { cn } from "../../lib/cn.ts";

/** Muted note under a list (e.g. "Source: archive, 240 titles"); `text` is already translated. */
export function ListFootnote({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}): ReactNode {
  return (
    <p role="note" className={cn("m-0 text-xs text-muted-foreground", className)}>
      {text}
    </p>
  );
}
