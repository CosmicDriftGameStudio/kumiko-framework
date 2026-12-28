import { type ReactNode, useRef, useState } from "react";
import { usePrimitives, useTranslation } from "../../index.ts";
import { useOverflows } from "../lib/use-overflows.ts";

const DEFAULT_CLAMP_LINES = 16;

/** Clamps content to `lines`; the toggle shows only while the content actually overflows. */
export function ClampedText({
  children,
  lines = DEFAULT_CLAMP_LINES,
  moreLabelKey = "kumiko.widget.message-thread.showMore",
  maxHeightPx,
  testId,
}: {
  readonly children: ReactNode;
  readonly lines?: number;
  /** Translation key of the toggle while the content is clamped. */
  readonly moreLabelKey?: string;
  /** Clamps by height instead of lines, for content line-clamp cannot reach such as a framed html mail. */
  readonly maxHeightPx?: number;
  readonly testId?: string;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const overflows = useOverflows(contentRef, expanded);

  return (
    <div data-testid={testId} className="flex flex-col items-start gap-1">
      <div
        ref={contentRef}
        className="w-full"
        style={
          expanded
            ? undefined
            : maxHeightPx !== undefined
              ? {
                  maxHeight: maxHeightPx,
                  overflow: "hidden",
                  // A height cut can fall through a line; the fade keeps that from reading as broken text.
                  maskImage: "linear-gradient(to bottom, black 60%, transparent)",
                }
              : {
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: lines,
                  overflow: "hidden",
                }
        }
      >
        {children}
      </div>
      {(overflows || expanded) && (
        <Button
          variant="link"
          size="sm"
          expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {t(expanded ? "kumiko.widget.message-thread.showLess" : moreLabelKey)}
        </Button>
      )}
    </div>
  );
}
