import type { ReactNode } from "react";
import type { CardOptions } from "../../card-options.ts";
import type { CardProps } from "../../index.ts";
import { InsideScreenFormColumnContext } from "../../inside-screen-form-column-context.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import "../react-css-custom-properties.ts";
import { cardFooter, cardFooterBorder, cardFooterInset, cardSurface } from "./card-styles.ts";
import { FormScreenShell } from "./form.tsx";

function cardBodyPadding(inline: boolean, hasHeader: boolean): string {
  if (inline) return "px-4 pb-4 pt-3";
  return hasHeader
    ? "px-[var(--card-padding)] pb-[var(--card-padding)]"
    : "p-[var(--card-padding)]";
}

function CardTitleRow({
  slots,
  inline,
  labelTitle,
  titleIcon,
  titleOnNarrow,
}: {
  readonly slots: NonNullable<CardProps["slots"]>;
  readonly inline: boolean;
  readonly labelTitle: boolean;
  readonly titleIcon: CardOptions["titleIcon"];
  readonly titleOnNarrow: CardOptions["titleOnNarrow"];
}): ReactNode {
  const { title, subtitle, headerActions } = slots;
  const titleContent = (
    <>
      {titleIcon !== undefined && (
        <Icon name={titleIcon} className="size-4 text-muted-foreground" />
      )}
      {title}
    </>
  );
  const titleLayout = cn(
    titleIcon !== undefined && "flex items-center gap-2",
    titleOnNarrow === false && "max-sm:hidden",
  );
  if (inline) {
    return (
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        {title !== undefined && (
          <h3 className={cn("m-0 text-sm font-semibold", titleLayout)}>{titleContent}</h3>
        )}
        {subtitle !== undefined && (
          <div className="text-[12.5px] text-muted-foreground">{subtitle}</div>
        )}
        {headerActions !== undefined && <div className="ml-auto">{headerActions}</div>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        {title !== undefined && (
          <h3
            className={cn(
              labelTitle
                ? "text-[12.5px] font-semibold uppercase leading-none tracking-[0.06em] text-muted-foreground"
                : "text-base font-semibold leading-none tracking-tight",
              titleLayout,
            )}
          >
            {titleContent}
          </h3>
        )}
        {subtitle !== undefined && <div className="text-sm text-muted-foreground">{subtitle}</div>}
      </div>
      {headerActions}
    </div>
  );
}

// Generic card chrome (rounded-xl like the entity card), slot- and
// options-based so the contract grows additively and consumers never have
// to migrate.
export function DefaultCard({
  slots,
  options,
  className,
  testId,
  dataAttributes,
  children,
}: CardProps): ReactNode {
  const screenBody = options?.screenBody ?? false;
  const padded = screenBody ? false : (options?.padded ?? true);
  const radius = options?.radius ?? "xl";
  const footerBordered = options?.footerBordered ?? true;
  const footerInset = options?.footerInset ?? true;
  const fillHeight = options?.fillHeight ?? false;
  const framed = screenBody ? false : (options?.framed ?? true);
  const s = slots ?? {};
  const inlineHeader = options?.headerLayout === "inline";
  const hasTitleRow =
    s.title !== undefined || s.subtitle !== undefined || s.headerActions !== undefined;
  const defaultHeader =
    hasTitleRow || s.headerContent !== undefined ? (
      <div
        className={cn(
          "flex flex-col gap-3",
          options?.headerPadding === "flush"
            ? "px-0 pt-1 pb-2"
            : inlineHeader
              ? "px-4 pt-3.5"
              : "px-[var(--card-padding)] pt-6 pb-4",
          fillHeight && "shrink-0",
        )}
      >
        {hasTitleRow && (
          <CardTitleRow
            slots={s}
            inline={inlineHeader}
            labelTitle={options?.titleStyle === "label"}
            titleIcon={options?.titleIcon}
            titleOnNarrow={options?.titleOnNarrow}
          />
        )}
        {/* Own full-width row: beside the actions, block content would end at
            a different right edge than the card body below it. */}
        {s.headerContent}
      </div>
    ) : null;
  const header = s.header ?? defaultHeader;
  const hasHeader = header !== null && header !== undefined;
  const card = (
    <div
      {...dataAttributes}
      data-slot="card"
      data-testid={testId}
      className={cn(
        framed ? cardSurface({ radius, flat: options?.flat }) : "flex flex-col",
        // An unframed card has no radius to clip; overflow-hidden would also
        // zero its flex-item min-height and cut off content inside a scroller.
        (framed || fillHeight) && "overflow-hidden",
        // Same "no flex-1" reasoning as DefaultForm's own fillHeight card:
        // sizes to content and only shrinks (min-h-0) once
        // an ancestor is itself height-constrained.
        fillHeight && "min-h-0 flex flex-col",
        className,
      )}
    >
      {header}
      {/* != null covers undefined AND explicit null; a `false` child (from
          `cond && <El/>`) still renders no visible content either way. */}
      {children != null && (
        <div
          className={cn(
            "grow",
            screenBody && "flex flex-col gap-6",
            padded && cardBodyPadding(inlineHeader, hasHeader),
            // The one region allowed to shrink and scroll internally — mirrors
            // FormSections' fillHeight === true && "min-h-0" treatment of the
            // section it wraps.
            fillHeight && "min-h-0 flex flex-col",
          )}
        >
          {children}
        </div>
      )}
      {s.footer !== undefined && s.footer !== null && s.footer !== false && (
        <div
          className={cn(
            cardFooter,
            footerInset && cardFooterInset,
            footerBordered && cardFooterBorder,
            fillHeight && "shrink-0",
          )}
        >
          {s.footer}
        </div>
      )}
    </div>
  );
  return (
    <InsideScreenFormColumnContext.Provider value={false}>
      {screenBody ? <FormScreenShell>{card}</FormScreenShell> : card}
    </InsideScreenFormColumnContext.Provider>
  );
}
