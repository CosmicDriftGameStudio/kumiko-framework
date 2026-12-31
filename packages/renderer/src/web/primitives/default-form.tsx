import { type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import {
  FlushDrawerBodyProvider,
  type FormProps,
  InsideDrawerProvider,
  useFlushDrawerBody,
  useInPlaceForm,
  useInsideDrawer,
  useTranslation,
} from "../../index.ts";
import { InsideScreenFormColumnContext } from "../../inside-screen-form-column-context.ts";
import { cn } from "../lib/cn.ts";
import { screenFormColumnWidthClassName, screenPaddingClassName } from "./layout.tsx";
import "../react-css-custom-properties.ts";
import { cardSurface } from "./card-styles.ts";
import {
  BareFormContext,
  DrawerBodyContext,
  EmbeddedFormContext,
  InsideFormContext,
  ScreenFormContext,
  ScreenWidthContext,
} from "./contexts.tsx";
import {
  FORM_SCROLL_ATTRIBUTE,
  FormFooter,
  FormRoot,
  FormScreenShell,
  FormSectionNav,
  FormSections,
  FormTitleBlock,
  isPinnedFooter,
  SECTION_NAV_MIN_ITEMS,
} from "./form.tsx";
import { unsavedStatusText } from "./form-footer-parts.tsx";
import { STICKY_FOOTER_SPACER_CLASS } from "./sticky-action-bar.tsx";

// Form inside the Drawer primitive: the drawer header carries the title, so
// only the description (as help text), the scrolling sections and a pinned
// footer remain. The scroll area is a sibling of the footer, never its parent.
function FormSummaryBox({ summary, testId }: Pick<FormProps, "summary" | "testId">): ReactNode {
  if (summary === undefined) return null;
  return (
    <div
      data-testid={testId !== undefined ? `${testId}-summary` : undefined}
      className="flex flex-col gap-[3px] rounded-[9px] border border-l-[3px] border-border-strong border-l-primary bg-card px-4 py-[13px]"
    >
      <span className="text-[15px] leading-[21px] font-semibold text-foreground">
        {summary.title}
      </span>
      {summary.subtitle !== undefined && (
        <span className="text-[13.5px] text-foreground-secondary">{summary.subtitle}</span>
      )}
    </div>
  );
}

function DrawerFormLayout(props: FormProps): ReactNode {
  const { subtitle, actions, secondaryActions, summary, testId, children } = props;
  const { liveNotice, errorBanner, headerRegion } = props;
  // A drawer stacks its fields; a form shown in place of a detail's tab content has the width of a page.
  const stacksFields = !useInPlaceForm();
  const flush = useFlushDrawerBody();
  return (
    <FormRoot {...rootProps(props)} className="flex h-full min-h-0 w-full flex-col">
      <div
        {...{ [FORM_SCROLL_ATTRIBUTE]: "" }}
        data-testid={testId !== undefined ? `${testId}-scroll` : undefined}
        className={cn(
          "relative flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto",
          flush ? "pt-1 pb-3" : "px-6 py-5",
        )}
      >
        <FormSummaryBox summary={summary} testId={testId} />
        {subtitle !== undefined && (
          <p
            data-testid={testId !== undefined ? `${testId}-subtitle` : undefined}
            className="text-[13px] text-foreground-secondary"
          >
            {subtitle}
          </p>
        )}
        <InsideFormContext.Provider value={true}>
          <ScreenFormContext.Provider value={true}>
            <InsideDrawerProvider value={false}>
              <DrawerBodyContext.Provider value={stacksFields}>
                <FlushDrawerBodyProvider value={false}>
                  <div className="flex flex-col gap-5">
                    {headerRegion}
                    {children}
                  </div>
                </FlushDrawerBodyProvider>
              </DrawerBodyContext.Provider>
            </InsideDrawerProvider>
          </ScreenFormContext.Provider>
        </InsideFormContext.Provider>
      </div>
      <LiveNoticeSlot notice={liveNotice} />
      <ErrorBannerSlot banner={errorBanner} className="px-6 py-2" />
      {(actions !== undefined || secondaryActions !== undefined) && (
        <div
          data-testid={testId !== undefined ? `${testId}-footer` : undefined}
          className="flex h-16 shrink-0 items-center justify-end gap-2 border-t border-border px-6 max-sm:[&>button:only-of-type]:flex-1"
        >
          {secondaryActions}
          {actions}
        </div>
      )}
    </FormRoot>
  );
}

// Sibling right above the action bar: it never scrolls away, with the phone keyboard open either.
function LiveNoticeSlot({ notice }: { readonly notice: ReactNode }): ReactNode {
  if (notice === undefined) return null;
  return <div className="shrink-0 px-6 py-2 max-sm:px-4">{notice}</div>;
}

// Right above the buttons the user just pressed. Over a scrolling body the fields move up with it, so it
// never covers the one just edited; elsewhere it scrolls itself and the buttons below it into view.
function ErrorBannerSlot({
  banner,
  className,
}: {
  readonly banner: ReactNode;
  readonly className?: string | false;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const shown = Boolean(banner);
  useLayoutEffect(() => {
    const slot = ref.current;
    if (!shown || slot === null) return;
    const scroller = slot.parentElement?.querySelector(`[${FORM_SCROLL_ATTRIBUTE}]`);
    if (scroller) scroller.scrollTop += slot.offsetHeight;
    else slot.scrollIntoView?.({ block: "nearest" });
  }, [shown]);
  if (!shown) return null;
  return (
    <div ref={ref} className={cn("shrink-0 scroll-mb-20", className)}>
      <div className="flex max-h-[40dvh] flex-col gap-2 overflow-y-auto">{banner}</div>
    </div>
  );
}

function EmbeddedFormLayout(props: FormProps): ReactNode {
  const { actions, secondaryActions, unsavedCount, liveNotice, testId, children } = props;
  const { errorBanner } = props;
  const t = useTranslation();
  return (
    <FormRoot {...rootProps(props)} className="flex w-full flex-col gap-6">
      <FormSections chromeless stickyActions={undefined} fillHeight={false} screenForm>
        {children}
      </FormSections>
      {liveNotice}
      <ErrorBannerSlot banner={errorBanner} />
      {(actions !== undefined || secondaryActions !== undefined) && (
        <div
          data-testid={testId !== undefined ? `${testId}-footer` : undefined}
          className="flex flex-wrap items-center gap-2"
        >
          {actions}
          {secondaryActions}
          {unsavedCount !== undefined && unsavedCount > 0 && (
            <span
              data-testid={testId !== undefined ? `${testId}-unsaved` : undefined}
              className="flex items-center gap-2 text-[13px] text-foreground-secondary"
            >
              <span
                className="size-1.5 shrink-0 rounded-full bg-status-active"
                aria-hidden="true"
              />
              {unsavedStatusText(t, unsavedCount)}
            </span>
          )}
        </div>
      )}
    </FormRoot>
  );
}

function FormSidebarColumn({ sidebar }: { readonly sidebar: ReactNode }): ReactNode {
  if (sidebar === undefined) return null;
  // Below xl the column stacks under the form; self-start there would size it to its content (a full-width PDF page) instead of the screen.
  return <aside className="min-w-0 flex-1 xl:sticky xl:top-0 xl:self-start">{sidebar}</aside>;
}

function rootProps({ onSubmit, focusFirstErrorKey, testId }: FormProps) {
  return { onSubmit, focusFirstErrorKey, testId };
}

function titleProps({ title, subtitle, titleAction, testId }: FormProps) {
  return { title, subtitle, titleAction, testId };
}

type FormParts = { readonly sections: ReactNode; readonly footer: ReactNode };

// Embedded (AuthCard etc.): bare <form>, stacked fields with gap; the
// container carries card/title itself, otherwise card-in-card.
function bareFormLayout(props: FormProps): ReactNode {
  const { headerRegion, liveNotice, errorBanner, actions, secondaryActions, children } = props;
  return (
    <FormRoot
      {...rootProps(props)}
      className={cn(
        "flex flex-col gap-4",
        // Bare forms stack sections without a card; without a divider a
        // section boundary reads as a layout gap, not structure.
        "[&>section:not(:first-child)]:border-t",
      )}
    >
      {headerRegion}
      <InsideFormContext.Provider value={true}>{children}</InsideFormContext.Provider>
      {liveNotice}
      <ErrorBannerSlot banner={errorBanner} />
      {(secondaryActions !== undefined || actions !== undefined) && (
        <div className="flex items-center justify-end gap-2">
          {secondaryActions}
          {actions}
        </div>
      )}
    </FormRoot>
  );
}

// Screen form: no card. A padded scroll surface holds the form column and,
// from xl, the section navigation; the footer stays pinned below it.
function screenFormLayout(
  props: FormProps,
  { sections, footer }: FormParts,
  screenFormWidth: FormProps["width"],
): ReactNode {
  const { testId, sectionNav, sideRail, sidebar, summary, headerRegion } = props;
  const hasSidebar = sidebar !== undefined;
  const showsSectionNav =
    !hasSidebar && sectionNav !== undefined && sectionNav.length >= SECTION_NAV_MIN_ITEMS;
  return (
    <FormRoot {...rootProps(props)} className="flex h-full min-h-0 w-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {sideRail}
        <div
          {...{ [FORM_SCROLL_ATTRIBUTE]: "" }}
          data-testid={testId !== undefined ? `${testId}-scroll` : undefined}
          // relative: the hidden inputs of switches and radios are absolutely positioned; without an anchor here they stretch the document itself.
          className={cn("relative min-h-0 flex-1 overflow-y-auto", screenPaddingClassName)}
        >
          <div className={cn("flex gap-18", hasSidebar && "flex-col xl:flex-row")}>
            <div
              className={cn(
                "flex w-full min-w-0 flex-col gap-9",
                screenFormWidth !== undefined
                  ? screenFormColumnWidthClassName[screenFormWidth]
                  : "max-w-[640px]",
                // Not with a sidebar: the :has() selector would outrank its 50% split.
                screenFormWidth === undefined && !hasSidebar && "has-[[data-wide-list]]:max-w-4xl",
                hasSidebar && "xl:max-w-[50%]",
              )}
            >
              {headerRegion !== undefined && (
                // Own flex container: the header parts carry `order` classes that must not reach the sections.
                <div className="flex flex-col gap-9 empty:hidden">
                  <InsideScreenFormColumnContext.Provider value={true}>
                    {headerRegion}
                  </InsideScreenFormColumnContext.Provider>
                </div>
              )}
              <FormTitleBlock {...titleProps(props)} bordered={false} fillHeight={false} />
              <FormSummaryBox summary={summary} testId={testId} />
              {sections}
            </div>
            <FormSidebarColumn sidebar={sidebar} />
            {showsSectionNav && <FormSectionNav items={sectionNav} />}
          </div>
        </div>
      </div>
      {footer}
    </FormRoot>
  );
}

// Tab content: the head card is the ONLY card on the
// screen, so a tabbed projectionDetail's tab content must render as a
// sibling of that card, not nest another one around itself — chromeless
// skips the card wrapper and its border/padding so sections and footer
// sit directly on the page background, same edge as a standalone list
// screen. Title/subtitle still render unbordered: RenderEdit's tabs
// caller already blanks the per-section title via hideSectionTitles, but
// the screen-level subtitle (screen.description) is independent of that
// and must survive tabs mode.
function chromelessFormLayout(props: FormProps, { sections, footer }: FormParts): ReactNode {
  const { testId, fillHeight, stickyActions, headerRegion } = props;
  // Pinned footer (fillHeight + stickyActions): the footer is a full-bleed
  // sibling BELOW the padded shell, so the shell's bottom inset does not float
  // it above the viewport edge; the shell shrinks (`flex-1`) to make room.
  const pinnedFooter = isPinnedFooter(stickyActions, fillHeight);
  const pinnedShellClassName = pinnedFooter ? "h-auto flex-1 pb-6" : undefined;
  return (
    <FormRoot
      {...rootProps(props)}
      className={cn("flex flex-col w-full", fillHeight === true && "h-full min-h-0")}
    >
      <FormScreenShell
        maxWidth="full"
        {...(fillHeight === true && { fillHeight: true })}
        className={cn("!p-0", pinnedShellClassName)}
      >
        {headerRegion !== undefined && (
          // The list toolbar under the tab strip brings ~10px of its own; pb-1.5 tops that up to the 16px content gap.
          <div
            data-testid={testId !== undefined ? `${testId}-header-region` : undefined}
            className={cn("flex flex-col pb-1.5", fillHeight === true && "shrink-0")}
          >
            {headerRegion}
          </div>
        )}
        <FormTitleBlock {...titleProps(props)} bordered={false} fillHeight={fillHeight} />
        {sections}
        {!pinnedFooter && footer}
      </FormScreenShell>
      {pinnedFooter && footer}
    </FormRoot>
  );
}

// One card form: title as header (no divider under it), sections divided
// between each other, muted action footer. Shell width comes from
// FormScreenShell (layout.width, else the app-wide screenWidth default, else
// 4xl).
function cardFormLayout(props: FormProps, { sections, footer }: FormParts): ReactNode {
  const { width, fillHeight, stickyActions, headerRegion } = props;
  // Pinned like in chromelessFormLayout: the footer leaves the padded shell.
  const pinnedFooter = isPinnedFooter(stickyActions, fillHeight);
  const pinnedShellClassName = pinnedFooter ? "h-auto flex-1 pb-6" : undefined;
  return (
    <FormRoot
      {...rootProps(props)}
      className={cn("flex flex-col w-full", fillHeight === true && "h-full min-h-0")}
    >
      <FormScreenShell
        {...(width !== undefined && { maxWidth: width })}
        {...(fillHeight === true && { fillHeight: true })}
        {...(pinnedShellClassName !== undefined && { className: pinnedShellClassName })}
      >
        {headerRegion !== undefined && (
          <div className={cn("flex flex-col gap-6 mb-8", fillHeight === true && "shrink-0")}>
            {headerRegion}
          </div>
        )}
        <div
          data-slot="card"
          className={cn(
            cardSurface(),
            "overflow-hidden",
            // No flex-1: a fillHeight card sizes to its content (flex's
            // initial 0 1 auto) and only claims more than that once its
            // FormScreenShell ancestor is itself height-constrained and
            // shrinks it back down via min-h-0 — flex-1 would instead force
            // it to always fill the remaining height, stretching a short
            // relatedList tab to the bottom of the panel.
            // The min-height floor keeps the card from collapsing to ~0 on short
            // viewports; the shell then overflows and <main> scrolls instead of
            // the overflow-hidden card clipping the table.
            fillHeight === true && "min-h-64 flex flex-col",
            pinnedFooter && "flex-1",
          )}
        >
          <FormTitleBlock {...titleProps(props)} bordered={true} fillHeight={fillHeight} />
          {sections}
          {!pinnedFooter && footer}
        </div>
      </FormScreenShell>
      {pinnedFooter && footer}
    </FormRoot>
  );
}

export function DefaultForm(props: FormProps): ReactNode {
  const { children, errorBanner, fillHeight, chromeless, stickyActions, unsavedCount } = props;
  const insideDrawer = useInsideDrawer();
  const isEmbeddedForm = useContext(EmbeddedFormContext);
  const contextWidth = useContext(ScreenWidthContext);
  const isBareForm = useContext(BareFormContext);
  if (isBareForm) return bareFormLayout(props);
  if (insideDrawer) return <DrawerFormLayout {...props} />;
  if (isEmbeddedForm) return <EmbeddedFormLayout {...props} />;

  // A bar fixed over the page would cover the banner, so the banner takes over the spacer of the sections.
  const errorUnderFixedBar = Boolean(errorBanner) && stickyActions === true && fillHeight !== true;
  const isScreenForm = props.screenForm === true && fillHeight === true && chromeless !== true;
  const sections = (
    <FormSections
      chromeless={chromeless === true}
      stickyActions={errorUnderFixedBar ? false : stickyActions}
      fillHeight={fillHeight}
      screenForm={isScreenForm}
    >
      {children}
    </FormSections>
  );
  const footer = (
    <>
      <LiveNoticeSlot notice={props.liveNotice} />
      <ErrorBannerSlot
        banner={errorBanner}
        className={cn(
          "py-2",
          chromeless === true || isPinnedFooter(stickyActions, fillHeight)
            ? "px-6 max-sm:px-4"
            : "px-[var(--card-padding)]",
          errorUnderFixedBar && STICKY_FOOTER_SPACER_CLASS,
        )}
      />
      <FormFooter
        actions={props.actions}
        secondaryActions={props.secondaryActions}
        testId={props.testId}
        chromeless={chromeless === true}
        stickyActions={stickyActions}
        fillHeight={fillHeight}
        {...(unsavedCount !== undefined && { unsavedCount })}
        railed={props.sideRail !== undefined}
      />
    </>
  );
  const parts = { sections, footer };
  if (isScreenForm) return screenFormLayout(props, parts, props.width ?? contextWidth);
  if (chromeless === true) return chromelessFormLayout(props, parts);
  return cardFormLayout(props, parts);
}
