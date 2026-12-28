import { Phone } from "lucide-react";
import { type ReactNode, useContext, useId, useRef, useState } from "react";
import { telHref } from "../../headless/format/phone.ts";
import { useDisclosure } from "../../hooks/use-disclosure.ts";
import type { DisclosureProps, HistoryListProps, RecordNextStepProps } from "../../index.ts";
import { InsideScreenFormColumnContext } from "../../inside-screen-form-column-context.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { useOverflows } from "../lib/use-overflows.ts";
import { StatusBadge } from "../widgets/status-badge.tsx";

const OVERLINE = "m-0 text-sm text-muted-foreground";
const BIG = "m-0 text-xl font-semibold text-foreground sm:text-2xl";
// On the phone number and contact action are two buttons side by side.
const PHONE_BUTTON =
  "max-sm:flex max-sm:h-13 max-sm:items-center max-sm:justify-center max-sm:gap-2 max-sm:rounded-lg max-sm:border max-sm:border-border-strong max-sm:bg-card max-sm:px-3 max-sm:text-base max-sm:whitespace-nowrap max-sm:no-underline";
const PHONE_ACTION =
  "max-sm:[&_button]:h-13 max-sm:[&_button]:w-full max-sm:[&_button]:rounded-lg max-sm:[&_button]:border max-sm:[&_button]:border-border-strong max-sm:[&_button]:bg-card max-sm:[&_button]:px-4 max-sm:[&_button]:text-foreground";

export function DefaultRecordNextStep({ next, contact }: RecordNextStepProps): ReactNode {
  const insideScreenFormColumn = useContext(InsideScreenFormColumnContext);
  return (
    <div className={cn("shrink-0", !insideScreenFormColumn && "px-6 py-2 max-sm:px-4")}>
      <section
        aria-label={next?.title ?? contact?.title}
        className="flex flex-col gap-4 rounded-xl bg-muted p-5 md:flex-row md:gap-6"
      >
        {next !== undefined && (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className={OVERLINE}>{next.title}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className={cn(BIG, "break-words")}>{next.headline}</p>
              {next.due !== undefined && (
                <StatusBadge tone={next.due.tone ?? "muted"} dot={false}>
                  {next.due.text}
                </StatusBadge>
              )}
            </div>
            {next.note !== undefined && (
              <p className="m-0 whitespace-pre-wrap break-words text-foreground-secondary">
                {next.note}
              </p>
            )}
          </div>
        )}
        {contact !== undefined && (
          <div
            className={cn(
              "flex min-w-0 flex-col items-start gap-1 max-sm:flex-row max-sm:flex-wrap max-sm:gap-2 md:w-2/5",
              next !== undefined &&
                "border-t border-border pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-6",
            )}
          >
            {contact.title !== undefined && (
              <p className={cn(OVERLINE, "max-sm:w-full")}>{contact.title}</p>
            )}
            {contact.phone !== undefined && <ContactPhone phone={contact.phone} />}
            {contact.action !== undefined && (
              <div className={cn("max-sm:flex-auto", PHONE_ACTION)}>{contact.action}</div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function ContactPhone({ phone }: { readonly phone: string }): ReactNode {
  const href = telHref(phone);
  // A field without any digit ("on request") is a note, not a number to dial.
  if (href === undefined) return <span className={BIG}>{phone}</span>;
  return (
    <a
      href={href}
      className={cn(BIG, "underline-offset-4 hover:underline", PHONE_BUTTON, "max-sm:flex-auto")}
    >
      <Phone aria-hidden="true" className="size-4 shrink-0 sm:hidden" />
      {phone}
    </a>
  );
}

function HistoryEntry({
  item,
  hasIconColumn,
  moreLabel,
  lessLabel,
}: {
  readonly item: HistoryListProps["items"][number];
  readonly hasIconColumn: boolean;
  readonly moreLabel: string;
  readonly lessLabel: string;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);
  const long = useOverflows(textRef, open);
  return (
    <li className="flex items-start gap-3 py-3">
      {hasIconColumn && (
        <span className="flex w-5 shrink-0 justify-center pt-0.5 text-muted-foreground">
          {item.icon !== undefined && <Icon name={item.icon} className="size-4" />}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="m-0 font-semibold text-foreground">{item.title}</p>
        {item.text !== "" && (
          <p
            ref={textRef}
            className={cn(
              "m-0 whitespace-pre-wrap break-words text-muted-foreground",
              !open && "line-clamp-6",
            )}
          >
            {item.text}
          </p>
        )}
        {long && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="self-start text-sm text-primary underline-offset-4 hover:underline"
          >
            {open ? lessLabel : moreLabel}
          </button>
        )}
        {item.actions}
      </div>
      {item.date !== undefined && (
        <span className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
          {item.date}
        </span>
      )}
    </li>
  );
}

export function DefaultHistoryList({ items, moreLabel, lessLabel }: HistoryListProps): ReactNode {
  const hasIconColumn = items.some((item) => item.icon !== undefined);
  return (
    <ul className="m-0 list-none divide-y divide-border p-0">
      {items.map((item) => (
        <HistoryEntry
          key={item.id}
          item={item}
          hasIconColumn={hasIconColumn}
          moreLabel={moreLabel}
          lessLabel={lessLabel}
        />
      ))}
    </ul>
  );
}

// Not <details>: the actions share the title's row, and a button inside <summary> is not
// reachable for every reader.
export function DefaultDisclosure({
  title,
  actions,
  children,
  reveal,
}: DisclosureProps): ReactNode {
  const { open, onOpen, onToggle } = useDisclosure();
  // Opened in the same render, so the form can focus the field that carries the error.
  if (reveal === true && !open) onOpen();
  const contentId = useId();
  const sectionRef = useRef<HTMLDivElement>(null);
  const toggle = (): void => {
    onToggle();
    // Opened at the lower edge, the content would stay out of sight.
    if (!open)
      requestAnimationFrame(() =>
        sectionRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }),
      );
  };
  return (
    <div ref={sectionRef} className="max-sm:scroll-mb-24">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm py-3 text-left font-semibold focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon
            name="chevron-right"
            className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")}
          />
          {title}
        </button>
        {open && actions !== undefined && (
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
        )}
      </div>
      <div id={contentId} hidden={!open} className="pt-2">
        {children}
      </div>
    </div>
  );
}
