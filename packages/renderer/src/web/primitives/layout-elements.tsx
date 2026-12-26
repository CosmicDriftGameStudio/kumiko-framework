import {
  Children,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from "react";
import { isSafeHref } from "../../headless/index.ts";
import type {
  FieldCellWidth,
  FillContainerProps,
  GridCellProps,
  GridProps,
  HeadingProps,
  LinkProps,
  ProgressProps,
  SectionProps,
  StepBarProps,
  TextProps,
  WizardStepGroupProps,
} from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { buttonVariants } from "../ui/button.tsx";
import { ProgressBar } from "../widgets/progress-bar.tsx";
import { StepBar } from "../widgets/step-bar.tsx";
import "../react-css-custom-properties.ts";
import { cardSurface } from "./card-styles.ts";
import { DrawerBodyContext, InsideFormContext, ScreenFormContext } from "./contexts.tsx";

// Desktop boards print the hint under the data, phone boards above it.
const SECTION_HINT_CLASS =
  "m-0 mt-3 text-[12.5px] text-muted-foreground max-sm:order-first max-sm:mb-3 max-sm:mt-0";

function SectionHint({ text, textNarrow, testId }: NonNullable<SectionProps["hint"]>): ReactNode {
  const firstSentenceEnd = text.indexOf(". ");
  const split = firstSentenceEnd === -1 ? text.length : firstSentenceEnd + 1;
  return (
    <p data-testid={testId} className={SECTION_HINT_CLASS}>
      {textNarrow !== undefined ? (
        <NarrowText text={text} narrow={textNarrow} />
      ) : (
        <>
          <strong className="font-semibold">{text.slice(0, split)}</strong>
          {text.slice(split)}
        </>
      )}
    </p>
  );
}

// The flex column lets the phone hint jump above the content via `order-first`.
function withSectionHint(children: ReactNode, hint: SectionProps["hint"]): ReactNode {
  if (hint === undefined) return children;
  return (
    <div className="flex flex-col">
      {children}
      <SectionHint {...hint} />
    </div>
  );
}

function NarrowText({ text, narrow }: { text: ReactNode; narrow: string }): ReactNode {
  return (
    <>
      <span className="max-sm:hidden">{text}</span>
      <span className="sm:hidden">{narrow}</span>
    </>
  );
}

function sectionHeader(props: SectionProps, insideScreenForm: boolean): ReactNode {
  const { title, subtitle, subtitleBelowLgOnly, titleOnNarrow, actions, testId, icon } = props;
  const labelTitle = props.titleStyle === "label";
  // A real heading (not CardTitle, a div) keeps screen reader navigation. `icon` only shows
  // beside a title. `actions` draw the title row even without a title, so a hideTitle
  // tabs section keeps them; they never move to a footer.
  const TitleTag = insideScreenForm ? "h2" : "h3";
  const titleBlock =
    title !== undefined || subtitle !== undefined ? (
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        {title !== undefined && (
          <TitleTag
            data-section-title=""
            data-testid={testId !== undefined ? `${testId}-title` : undefined}
            className={cn(
              "flex items-center gap-2",
              titleOnNarrow === false && "max-sm:hidden",
              labelTitle
                ? "text-[12.5px] font-semibold uppercase leading-none tracking-[0.06em] text-muted-foreground"
                : "text-base font-semibold leading-none tracking-tight",
            )}
          >
            {icon !== undefined && <Icon name={icon} className="size-4 text-muted-foreground" />}
            {title}
          </TitleTag>
        )}
        {subtitle !== undefined && (
          <div
            data-testid={testId !== undefined ? `${testId}-subtitle` : undefined}
            className={cn(
              "text-sm text-muted-foreground",
              insideScreenForm && "text-[13px] text-foreground-secondary",
              subtitleBelowLgOnly === true && "lg:hidden",
            )}
          >
            {subtitle}
          </div>
        )}
      </div>
    ) : null;
  if (titleBlock === null && actions === undefined) return null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      {titleBlock}
      {actions !== undefined && (
        <div
          data-testid={testId !== undefined ? `${testId}-actions` : undefined}
          className="ml-auto flex shrink-0 items-center gap-2"
        >
          {actions}
        </div>
      )}
    </div>
  );
}

// py-4 (not the standalone card's py-6): the border-t between sections already
// carries the section break, so the vertical gap only needs to read as roughly
// double the gap-4 field row spacing, not triple it.
function sectionInFormClass(insideScreenForm: boolean, labelTitle: boolean): string {
  if (!insideScreenForm) return "flex flex-col gap-4 px-6 py-4";
  if (labelTitle) return "flex scroll-mt-4 flex-col gap-2 [&:not(:first-of-type)]:pt-6";
  return "flex scroll-mt-4 flex-col gap-4 [&:not(:first-of-type)]:border-t [&:not(:first-of-type)]:border-border [&:not(:first-of-type)]:pt-7";
}

export function DefaultSection(props: SectionProps): ReactNode {
  const { id, children, variant = "default", layout = "stacked", hint, testId } = props;
  const labelTitle = props.titleStyle === "label";
  const insideForm = useContext(InsideFormContext);
  const insideScreenForm = useContext(ScreenFormContext);
  const header = sectionHeader(props, insideScreenForm);

  // Inside a form: divider-less section WITHOUT a card surface of its own.
  // The separator lines BETWEEN sections come from the divide-y wrapper in
  // the form.
  if (insideForm) {
    return (
      <section
        id={id}
        data-testid={testId}
        className={cn(
          sectionInFormClass(insideScreenForm, labelTitle),
          variant === "destructive" && "border-l-2 border-destructive/40",
          layout === "settings-list" && "@container max-w-[944px]",
        )}
      >
        {header}
        {withSectionHint(children, hint)}
      </section>
    );
  }

  // Standalone: own card, header flows into the body (no divider).
  // overflow-hidden clips the card's own corner radius correctly for
  // portaled overlays (Combobox/Select/Tooltip escape to document.body,
  // unaffected). A non-portaled overlay (e.g. a custom dropdown built
  // directly into `children`) WOULD get silently clipped — verify this
  // against any new standalone-section content that renders its own
  // non-portaled overlay.
  return (
    <div
      data-slot="card"
      data-testid={testId}
      className={cn(
        cardSurface(),
        "overflow-hidden",
        variant === "destructive" && "border-destructive/40",
      )}
    >
      <div className="flex flex-col gap-4 px-6 py-6">
        {header}
        {withSectionHint(children, hint)}
      </div>
    </div>
  );
}

function useRestoreFocusOnUnmount(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const trigger = document.activeElement;
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [enabled]);
}

export function DefaultFillContainer({
  children,
  testId,
  grow,
  className,
  restoreFocus,
  dataAttributes,
}: FillContainerProps): ReactNode {
  useRestoreFocusOnUnmount(restoreFocus === true);
  // flex-1 only on request (`grow`, set under fillScreenHeight): without it the
  // container sizes to its content and only shrinks (min-h-0), so a two-row
  // table in a non-fixed-height screen does not stretch.
  return (
    <div
      data-testid={testId}
      {...dataAttributes}
      className={cn("flex min-h-0 flex-col", grow === true && "flex-1", className)}
    >
      {children}
    </div>
  );
}

const DRAWER_FIELD_CELL_WIDTH_CLASS: Partial<Record<FieldCellWidth, string>> = {
  text: "w-full",
  money: "w-full [&_label]:whitespace-nowrap",
  select: "w-full",
};

const FIELD_CELL_WIDTH_CLASS: Readonly<Record<FieldCellWidth, string>> = {
  text: "w-full sm:w-60",
  number: "w-fit min-w-24 shrink-0 [&_label]:whitespace-nowrap [&_[data-slot=number-field]]:w-32",
  money: "w-40 shrink-0 [&_label]:whitespace-nowrap",
  date: "w-full sm:w-[200px]",
  timestamp: "w-full sm:w-[328px]",
  select: "w-full sm:w-60 sm:has-[[data-radio-list]]:w-full sm:has-[[data-segmented]]:w-full",
  full: "w-full",
  // self-start: the label shares the top line with neighbouring labels. The
  // switch (1.15rem) gets (h-9 input − switch) / 2 margin to sit on the input line.
  toggle: "w-auto min-w-40 shrink-0 self-start [&_[data-slot=switch]]:my-[0.55rem]",
};

type GridRootProps = HTMLAttributes<HTMLDivElement>;

function legendGrid(rootProps: GridRootProps, children: ReactNode, ruled: boolean): ReactNode {
  return (
    <div
      {...rootProps}
      data-legend=""
      className={cn(
        "grid items-start",
        ruled
          ? "grid-cols-[13rem_minmax(0,1fr)]"
          : "grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-3 [&>:nth-child(odd)]:whitespace-nowrap",
      )}
    >
      {ruled
        ? Children.map(children, (child, index) => (
            // Each cell carries its own hairline so it runs across the whole row, the term sits at content width inside.
            <div
              className={cn(
                "flex min-w-0 flex-wrap items-baseline break-words border-t border-border py-3",
                index % 2 === 0 ? "pr-4" : "",
                index < 2 ? "border-t-0" : "",
              )}
            >
              {child}
            </div>
          ))
        : children}
    </div>
  );
}

function factsGrid(
  rootProps: GridRootProps,
  children: ReactNode,
  columns: number,
  insideDrawerBody: boolean,
): ReactNode {
  const factStyle: CSSProperties = {
    "--grid-cols": `repeat(${columns}, minmax(0, 1fr))`,
    "--grid-cols-narrow": `repeat(${Math.min(columns, 2)}, minmax(0, 1fr))`,
  };
  const grid = (
    <div
      {...rootProps}
      data-facts=""
      className={cn(
        // Below `sm` the grid keeps two columns, so a wide drawer cell takes the whole row.
        insideDrawerBody && "max-sm:[&>[data-wide]]:[grid-column:1/-1]",
        "grid gap-x-6 gap-y-3 [&>*]:min-w-0 [&_[data-testid^=field-value-]]:[overflow-wrap:anywhere] [grid-template-columns:var(--grid-cols-narrow)] sm:[grid-template-columns:var(--grid-cols)] [&_label]:text-[12.5px] [&_label]:font-normal [&_label]:text-muted-foreground [&_[data-testid^=field-value-]]:text-sm [&_[data-testid^=field-value-]:not([data-concealed])]:font-medium [&_[data-testid^=field-value-]:not([data-concealed])]:text-foreground",
      )}
      style={factStyle}
    >
      {children}
    </div>
  );
  return insideDrawerBody ? <div className="@container">{grid}</div> : grid;
}

function trackGrid(
  rootProps: GridRootProps,
  children: ReactNode,
  columns: number,
  maxRows: number | undefined,
  insideDrawerBody: boolean,
): ReactNode {
  // Responsive: single-column when narrow (viewport below sm; inside a drawer, a drawer below
  // 380px), else the author-declared column count applies. The inline style writes a CSS
  // variable; the Tailwind class reads it with
  // `grid-template-columns: var(--grid-cols)`. A clean solution because
  // Tailwind JIT cannot resolve a dynamic `grid-cols-${N}`.
  const rowCount = Math.ceil(Children.toArray(children).length / columns);
  const clipped = maxRows !== undefined && rowCount > maxRows;
  // gridAutoRows is a minmax MIN, not a fixed height, so wrapped labels grow
  // their row instead of being clipped mid-row. maxHeight is therefore only
  // an approximation of "maxRows rows tall" — a row taller than the minimum
  // means fewer than maxRows rows end up visible before scrolling kicks in.
  // Themes may override --kumiko-grid-row-h (default 2.5rem, set in
  // styles.css) to change that minimum.
  // Mobile note: the grid collapses to 1 column below `sm` (see className),
  // but rowCount above is always computed against the desktop `columns` —
  // inline styles can't express a media query, so the mobile row count is
  // an under-count. Known, accepted.
  const style: CSSProperties = {
    "--grid-cols": `repeat(${columns}, minmax(0, 1fr))`,
    ...(clipped && {
      gridAutoRows: "minmax(var(--kumiko-grid-row-h, 2.5rem), auto)",
      maxHeight: `calc(${maxRows} * var(--kumiko-grid-row-h, 2.5rem) + ${maxRows - 1} * var(--kumiko-grid-gap, 1rem))`,
      overflowY: "auto",
    }),
  };
  const grid = (
    <div
      {...rootProps}
      className={cn(
        "grid gap-[var(--kumiko-grid-gap,1rem)] grid-cols-1",
        insideDrawerBody
          ? "@min-[380px]:[grid-template-columns:var(--grid-cols)]"
          : "sm:[grid-template-columns:var(--grid-cols)]",
      )}
      style={style}
    >
      {children}
    </div>
  );
  // A container query cannot size the element that declares the container.
  return insideDrawerBody ? <div className="@container">{grid}</div> : grid;
}

export function DefaultGrid({
  columns,
  children,
  testId,
  maxRows,
  flow,
  list,
  ariaLabelledBy,
  tight,
  facts,
  legend,
  ruled,
}: GridProps): ReactNode {
  const insideDrawerBody = useContext(DrawerBodyContext);
  const rootProps = {
    ...(ariaLabelledBy !== undefined && {
      role: "group" as const,
      "aria-labelledby": ariaLabelledBy,
    }),
    "data-testid": testId,
  };
  if (list === true) {
    return (
      <div {...rootProps} className="flex flex-col divide-y divide-border">
        {children}
      </div>
    );
  }
  if (legend === true) return legendGrid(rootProps, children, ruled === true);
  if (facts === true && typeof columns === "number") {
    return factsGrid(rootProps, children, columns, insideDrawerBody);
  }
  if (flow === true) {
    return (
      <div
        {...rootProps}
        className={cn(
          "flex gap-4",
          insideDrawerBody
            ? "flex-col items-start"
            : // items-end aligns inputs when labels wrap to different heights; a
              // below-control appendix grows only the one cell and would push its
              // neighbours down, so such rows align to the top instead. An error
              // line does the same: bottom-aligned, it would lift that field's
              // label above its neighbours'.
              "flex-wrap items-end has-[[data-appendix-below]]:items-start has-[[role=alert]]:items-start",
        )}
      >
        {children}
      </div>
    );
  }
  // "auto": content-sized items in a wrapping row (e.g. a metrics band of
  // self-sized tiles) instead of N equal-width, container-stretched tracks.
  // maxRows/scrolling don't apply — the row just wraps.
  if (columns === "auto") {
    return (
      <div
        {...rootProps}
        className={cn("flex flex-wrap items-center", tight === true ? "gap-2" : "gap-4")}
      >
        {children}
      </div>
    );
  }
  return trackGrid(rootProps, children, columns, maxRows, insideDrawerBody);
}

// Radio and checkbox inputs, and inputs driving a popup (combobox search), only end the field when focus leaves the cell.
function isTextControl(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  if (target.type === "radio" || target.type === "checkbox") return false;
  return target.getAttribute("role") !== "combobox" && !target.hasAttribute("aria-controls");
}

// A native focusout listener instead of onBlur: the cell is a plain layout div, and a JSX handler would make it an interactive element for a11y lint.
// A callback ref keeps the listener on the live node when the cell swaps its <div> branch.
function useFocusLeave(onLeave: (() => void) | undefined): (node: HTMLDivElement | null) => void {
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const detachRef = useRef<(() => void) | null>(null);
  return useCallback((cell: HTMLDivElement | null) => {
    detachRef.current?.();
    detachRef.current = null;
    if (cell === null) return;
    // The field counts as left when its input loses focus, also to a neighbour in the same
    // cell (info or reset icon): tabbing on from the input must not wait for the next stop.
    // Button-based controls (switch, combobox trigger) only count once focus leaves the cell,
    // otherwise opening their popup or moving to the sibling icon would end the field early.
    const handle = (event: globalThis.FocusEvent): void => {
      const { target, relatedTarget } = event;
      const cellLeft = !(relatedTarget instanceof Node && cell.contains(relatedTarget));
      if (isTextControl(target) || cellLeft) onLeaveRef.current?.();
    };
    cell.addEventListener("focusout", handle);
    detachRef.current = () => cell.removeEventListener("focusout", handle);
  }, []);
}

export function DefaultGridCell({
  span,
  width,
  hideOnNarrow,
  onFieldBlur,
  children,
}: GridCellProps): ReactNode {
  const insideDrawerBody = useContext(DrawerBodyContext);
  const cellRef = useFocusLeave(onFieldBlur);
  if (width !== undefined) {
    return (
      <div
        ref={cellRef}
        className={cn(
          "min-w-0 max-w-full",
          hideOnNarrow === true && "max-sm:hidden",
          width === "full" && "sm:[grid-column:1/-1]",
          insideDrawerBody
            ? (DRAWER_FIELD_CELL_WIDTH_CLASS[width] ?? FIELD_CELL_WIDTH_CLASS[width])
            : FIELD_CELL_WIDTH_CLASS[width],
        )}
      >
        {children}
      </div>
    );
  }
  const s = span !== undefined ? Math.min(span, 12) : 1;
  // Below `sm` the grid has one explicit column (see DefaultGrid); an unconditional
  // `span N` there would add implicit auto columns that squeeze the fr column.
  const style: CSSProperties = { "--grid-span": s };
  return (
    <div
      ref={cellRef}
      className={cn(
        "min-w-0",
        insideDrawerBody
          ? "@min-[380px]:[grid-column:span_var(--grid-span)]"
          : "sm:[grid-column:span_var(--grid-span)]",
        // A facts grid keeps two columns there, so a wide cell takes the explicit row instead.
        !insideDrawerBody && s > 1 && "max-sm:[grid-column:1/-1]",
        hideOnNarrow === true && "max-sm:hidden",
      )}
      style={style}
      data-wide={s > 1 ? "" : undefined}
    >
      {children}
    </div>
  );
}

export function DefaultText({
  variant = "body",
  decorative,
  concealed,
  narrow,
  announce,
  children,
  testId,
}: TextProps): ReactNode {
  if (narrow !== undefined) return <NarrowText text={children} narrow={narrow} />;
  const rootProps = { "data-testid": testId, ...(announce === true && { role: "status" }) };
  if (concealed === true) {
    return (
      <span
        {...rootProps}
        data-concealed=""
        className="inline-flex items-center gap-1.5 text-muted-foreground"
      >
        <Icon name="lock" className="size-3.5 shrink-0" />
        {children}
      </span>
    );
  }
  switch (variant) {
    case "code":
      return (
        <code
          {...rootProps}
          className="relative rounded bg-muted px-[0.3rem] py-[0.2rem] font-mono text-sm"
        >
          {children}
        </code>
      );
    case "small":
    case "error":
      return (
        <small
          {...rootProps}
          className={
            variant === "error" ? "text-xs text-destructive" : "text-xs text-muted-foreground"
          }
        >
          {children}
        </small>
      );
    case "required-mark":
      return (
        <span {...rootProps} data-required className="text-destructive">
          {children}
        </span>
      );
    case "muted":
      return (
        <span
          {...rootProps}
          {...(decorative === true && { "aria-hidden": true })}
          className="text-sm text-muted-foreground"
        >
          {children}
        </span>
      );
    default:
      // pre-line keeps the author's line breaks in read-only detail values (native shows them already).
      return (
        <span {...rootProps} className="whitespace-pre-line">
          {children}
        </span>
      );
  }
}

// ---- Link (anchor with button/muted look) ----

// `button` puts the primary button surface on a semantic <a> ("continue to" after a success),
// `muted` is the subtle secondary link.
// Modified and middle clicks keep the browser default (new tab/window).
export function isPlainPrimaryClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

// A download never navigates, so blob and inline image URLs are safe there. text/calendar is
// matched as the exact media type: browsers never execute it, a look-alike subtype could be.
function isSafeDownloadHref(href: string): boolean {
  return isSafeHref(href) || /^(?:blob:|data:image\/|data:text\/calendar[;,])/i.test(href.trim());
}

const LINK_VARIANT_CLASS: Readonly<Record<NonNullable<LinkProps["variant"]>, string>> = {
  default: "text-primary underline-offset-4 hover:underline",
  button: buttonVariants({ variant: "default" }),
  muted: "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
};

async function copyText(text: string | undefined): Promise<boolean> {
  if (text === undefined) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Denied or no clipboard: the caller tells the user to copy by hand.
    return false;
  }
}

export function DefaultLink({
  href,
  variant = "default",
  target,
  rel,
  download,
  onPress,
  onFollow,
  copyOnFollow,
  className,
  children,
  testId,
  dataAttributes,
}: LinkProps): ReactNode {
  const hrefIsSafe = download === undefined ? isSafeHref(href) : isSafeDownloadHref(href);
  return (
    <a
      href={hrefIsSafe ? href : "#"}
      {...(download !== undefined && { download })}
      target={target}
      rel={rel ?? (target === "_blank" ? "noopener noreferrer" : undefined)}
      {...dataAttributes}
      data-testid={testId}
      className={cn(LINK_VARIANT_CLASS[variant], className)}
      onClick={
        onPress !== undefined
          ? (event) => {
              if (!isPlainPrimaryClick(event)) return;
              event.preventDefault();
              onPress();
            }
          : onFollow === undefined
            ? undefined
            : () => void copyText(copyOnFollow).then(onFollow)
      }
    >
      {children}
    </a>
  );
}

export function DefaultProgress({ value, tone, ariaLabel, testId }: ProgressProps): ReactNode {
  return <ProgressBar value={value} tone={tone} ariaLabel={ariaLabel} testId={testId} />;
}

export function DefaultStepBar(props: StepBarProps): ReactNode {
  return <StepBar {...props} />;
}

export function DefaultWizardStepGroup({
  hidden,
  inset,
  children,
}: WizardStepGroupProps): ReactNode {
  const visibleClass = inset === true ? "flex min-w-0 flex-col gap-4 p-6" : "contents";
  return (
    <fieldset disabled={hidden} hidden={hidden} className={hidden ? undefined : visibleClass}>
      {children}
    </fieldset>
  );
}

// `section` looks like the section header in forms but stands alone, for custom screens.
const HEADING_CLASS: Readonly<Record<NonNullable<HeadingProps["variant"]>, string>> = {
  page: "text-xl font-semibold tracking-tight sm:text-2xl",
  section: "text-xs font-semibold uppercase tracking-wider text-muted-foreground",
  group: "text-base font-semibold text-foreground",
  caption: "m-0 text-sm font-semibold text-muted-foreground",
};

export function DefaultHeading({ variant = "page", children, testId }: HeadingProps): ReactNode {
  const Tag = variant === "page" ? "h1" : "h2";
  return (
    <Tag data-testid={testId} className={HEADING_CLASS[variant]}>
      {children}
    </Tag>
  );
}
