import { type ReactNode, useContext } from "react";
import type { BannerProps } from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import "../react-css-custom-properties.ts";
import { EmbeddedFormContext, InsideFormContext } from "./contexts.tsx";
import { fieldLabelId } from "./field.tsx";
import { useIsBelowSmViewport } from "./use-narrow-viewport.ts";

// ---- Banner (shadcn: Alert) ----

type BannerVariant = NonNullable<BannerProps["variant"]>;

const ICON_COLOR_CLASS: Record<BannerVariant, string> = {
  hint: "text-primary",
  info: "text-primary",
  primary: "text-primary",
  assist: "text-primary",
  ok: "text-status-ok",
  warning: "text-status-warn",
  error: "text-destructive",
  loading: "text-muted-foreground",
};

function variantClass(variant: BannerVariant, compact: boolean, barred: boolean): string {
  switch (variant) {
    case "error":
      return cn(
        "border-destructive/50 text-destructive bg-destructive/10 dark:border-destructive",
        barred && "border-l-4 border-l-destructive",
      );
    case "warning":
      return "border-status-warn/30 bg-status-warn-surface text-status-warn";
    case "ok":
      return cn(
        "border-status-ok/30 bg-status-ok-surface text-foreground",
        barred && "border-l-4 border-l-status-ok",
      );
    case "primary":
      return "border-l-4 border-l-primary bg-card text-card-foreground";
    case "assist":
      return "rounded-[9px] border-transparent border-l-[3px] border-l-primary bg-secondary px-3 py-2.5 text-primary font-medium";
    case "hint":
      return compact
        ? "border-border bg-card text-foreground"
        : "border-transparent bg-muted text-foreground";
    default:
      return "bg-card text-card-foreground";
  }
}

function BannerParts({ parts }: { readonly parts: BannerProps["parts"] }): ReactNode {
  // Parts are a static ordered list; the occurrence counter keeps repeated texts (separators) unique.
  const seen = new Map<string, number>();
  return parts?.map((part) => {
    const base = `${part.strong === true ? "strong" : "plain"}:${part.text}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    const key = `${base}:${occurrence}`;
    return part.strong === true ? (
      <strong key={key} className="font-semibold">
        {part.text}
      </strong>
    ) : (
      <span key={key}>{part.text}</span>
    );
  });
}

function BannerText({
  compact,
  title: fullTitle,
  narrowTitle,
  narrowText,
  titleTestId,
  children: fullText,
  parts,
  actionsBelow,
  inline,
  wrapsActions,
}: Pick<
  BannerProps,
  "title" | "narrowTitle" | "narrowText" | "titleTestId" | "children" | "parts"
> & {
  readonly compact: boolean;
  readonly inline: boolean;
  readonly wrapsActions: boolean;
  readonly actionsBelow: ReactNode;
}): ReactNode {
  const narrow = useIsBelowSmViewport();
  const title = narrow && narrowTitle !== undefined ? narrowTitle : fullTitle;
  const showsNarrowText = narrow && narrowText !== undefined;
  const body = (
    <>
      {showsNarrowText ? narrowText : fullText}
      {!showsNarrowText && <BannerParts parts={parts} />}
    </>
  );
  if (!compact && !inline) {
    return (
      <div className="min-w-0 flex-1">
        {title !== undefined && (
          <div data-testid={titleTestId} className="font-semibold">
            {title}
          </div>
        )}
        {body}
        {actionsBelow}
      </div>
    );
  }
  const hidesBodyOnPhone = inline && !showsNarrowText;
  return (
    // The key makes a switch from the stacked layout remount the text instead of reusing its wrapper.
    <div
      key="line"
      className={cn("min-w-0 grow", wrapsActions && "max-sm:min-w-[10rem] max-sm:basis-0")}
    >
      {inline && !compact && title !== undefined ? (
        <>
          <div
            data-testid={titleTestId}
            className={cn(
              "text-xs text-muted-foreground",
              !showsNarrowText && "max-sm:text-sm max-sm:font-semibold max-sm:text-foreground",
            )}
          >
            {title}
          </div>
          <div className={cn(hidesBodyOnPhone && "max-sm:hidden")}>{body}</div>
        </>
      ) : (
        <>
          {title !== undefined && (
            <>
              <strong data-testid={titleTestId} className="font-semibold">
                {title}
              </strong>{" "}
            </>
          )}
          <span className={cn(hidesBodyOnPhone && "max-sm:hidden")}>{body}</span>
        </>
      )}
    </div>
  );
}

// A form in a dashboard panel spans the panel; its notes keep the width of a form column.
function useFormColumnWidthClass(): string | undefined {
  const embedded = useContext(EmbeddedFormContext);
  const insideForm = useContext(InsideFormContext);
  return embedded && insideForm ? "max-w-[40rem]" : undefined;
}

function bannerRole(
  id: string | undefined,
  variant: BannerVariant,
  live: BannerProps["live"],
): "group" | "alert" | "status" | undefined {
  if (id !== undefined) return "group";
  if (variant === "error") return "alert";
  return live === "polite" ? "status" : undefined;
}

export function DefaultBanner({
  variant = "info",
  density = "default",
  icon,
  title,
  narrowTitle,
  narrowText,
  titleTestId,
  children,
  parts,
  actions,
  actionsPlacement = "end",
  padded,
  inline = false,
  busy = false,
  testId,
  id,
  live,
}: BannerProps): ReactNode {
  const compact = density === "compact";
  // A compact banner is one line, so its actions always stay at the end.
  const hasActions = actions !== undefined;
  const actionsBelow = actionsPlacement === "below" && !compact && hasActions;
  // On phones the actions leave the text line and wrap below it instead of squeezing the text.
  const wrapsActions = !compact && !actionsBelow && hasActions && variant !== "primary";
  const formColumnWidthClass = useFormColumnWidthClass();
  const banner = (
    <div
      role={bannerRole(id, variant, live)}
      // A <div> is not labelable, so a wrapping <Field>'s <label htmlFor> stays inert; point at its label id instead.
      {...(id !== undefined && { "aria-labelledby": fieldLabelId(id) })}
      data-testid={testId}
      data-variant={variant}
      data-density={density}
      className={cn(
        "relative flex w-full items-start border text-pretty",
        compact
          ? "gap-2 rounded-md px-2.5 py-2 text-[13px]"
          : "gap-3 rounded-lg px-3.5 py-2.5 text-sm",
        // Viewport breakpoint like the form footer bar; actions drop below the text on phones.
        !compact &&
          !actionsBelow &&
          hasActions &&
          variant === "primary" &&
          "flex-col items-start sm:flex-row sm:items-center",
        actionsBelow && "items-start",
        compact && hasActions && "items-center",
        wrapsActions && "max-sm:flex-wrap",
        variantClass(variant, compact, icon !== undefined),
        formColumnWidthClass,
      )}
    >
      {icon !== undefined && (
        <Icon
          name={icon}
          className={cn(
            "size-3.5 shrink-0 mt-[calc((1lh-0.875rem)/2)]",
            ICON_COLOR_CLASS[variant],
            busy && "motion-safe:animate-spin",
          )}
        />
      )}
      <BannerText
        compact={compact}
        inline={inline}
        wrapsActions={wrapsActions}
        title={title}
        narrowTitle={narrowTitle}
        narrowText={narrowText}
        titleTestId={titleTestId}
        parts={parts}
        actionsBelow={
          actionsBelow ? (
            <div data-slot="actions" className="mt-3 flex flex-wrap gap-2">
              {actions}
            </div>
          ) : undefined
        }
      >
        {children}
      </BannerText>
      {!actionsBelow && hasActions && (
        <div
          data-slot="actions"
          className={cn(
            compact && "shrink-0",
            wrapsActions && "max-sm:flex max-sm:w-full max-sm:flex-wrap max-sm:gap-2",
          )}
        >
          {actions}
        </div>
      )}
    </div>
  );
  // Page state: the banner sits alone in main (which no longer has padding).
  // The wrapper adds 24px outer spacing so the banner does not stick
  // edge-to-edge to the sidebar/browser.
  return padded === true ? <div className="p-6">{banner}</div> : banner;
}
