import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export type InfoBarTone = "active" | "muted" | "warn";

const INFO_BAR_TONE: Readonly<Record<InfoBarTone, string>> = {
  active: "bg-primary/10",
  muted: "bg-muted",
  warn: "bg-status-warn-surface",
};

// Height below the shell header: the rails and the center scroll on their own.
export function EditorFrame({
  testId,
  children,
}: {
  readonly testId: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      className="flex h-[calc(100svh-var(--shell-header-height))] min-h-[600px] flex-col"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

export function EditorInfoBar({
  tone,
  testId,
  origin,
  controls,
  links,
  overlays,
  children,
}: {
  readonly tone: InfoBarTone;
  readonly testId: string;
  /** Badge in front of the text: where the content comes from. */
  readonly origin?: ReactNode;
  /** Right side, before the links: locale switch and the editor's secondary action. */
  readonly controls?: ReactNode;
  readonly links?: ReactNode;
  readonly overlays?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      <div
        className={cn(
          "flex flex-wrap items-start gap-x-4 gap-y-1 border-b px-6 py-2 text-sm",
          INFO_BAR_TONE[tone],
        )}
        data-testid={testId}
        data-variant={tone === "warn" ? "warn" : undefined}
      >
        <span className="min-w-0 flex-1 basis-64">
          {origin} {children}
        </span>
        {controls !== undefined && (
          <div className="flex shrink-0 items-center gap-2">{controls}</div>
        )}
        {links !== undefined && <div className="flex shrink-0 items-center gap-4">{links}</div>}
      </div>
      {overlays}
    </>
  );
}

export function EditorBody({
  left,
  center,
  right,
  testId,
}: {
  readonly left?: ReactNode;
  readonly center: ReactNode;
  readonly right: ReactNode;
  readonly testId?: string;
}): ReactNode {
  const centerColumn = (
    <div className="flex min-h-[70svh] min-w-0 flex-col overflow-hidden bg-muted md:min-h-0">
      {center}
    </div>
  );
  if (left === undefined) {
    return (
      // Below md the rail stacks under the editor; beside it the editor would shrink to a sliver.
      <div
        className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_auto] content-start overflow-y-auto md:grid-cols-[minmax(0,1fr)_280px] md:grid-rows-1 md:overflow-y-visible"
        data-testid={testId}
      >
        {centerColumn}
        <aside className="border-t bg-background md:min-h-0 md:overflow-y-auto md:border-t-0 md:border-l">
          {right}
        </aside>
      </div>
    );
  }

  // Three columns leave a narrow window (1024px beside the app sidebar) too little room for the
  // page: there both rails share the left column, one below the other, and the center keeps its width.
  // DOM order stays left, center, right (focus order); only grid placement moves the rails.
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1" data-testid={testId}>
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[240px_minmax(0,1fr)_280px] @max-4xl:grid-cols-[240px_minmax(0,1fr)] @max-4xl:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
        <aside className="min-h-0 overflow-y-auto border-r bg-background @max-4xl:col-start-1 @max-4xl:row-start-1 @max-4xl:border-b">
          {left}
        </aside>
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-muted @max-4xl:col-start-2 @max-4xl:row-span-2 @max-4xl:row-start-1">
          {center}
        </div>
        <aside className="min-h-0 overflow-y-auto border-l bg-background @max-4xl:col-start-1 @max-4xl:row-start-2 @max-4xl:border-l-0 @max-4xl:border-r">
          {right}
        </aside>
      </div>
    </div>
  );
}
