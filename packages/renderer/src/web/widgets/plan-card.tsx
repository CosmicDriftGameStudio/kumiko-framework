import type { ReactNode } from "react";
import { usePrimitives, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";

export type PlanCardPrice = {
  readonly amount: string;
  readonly period?: string;
  /** Shown before the amount, e.g. "from" when prices differ per provider. */
  readonly prefix?: string;
  /** Small line under the price row, e.g. "plus VAT". */
  readonly note?: string;
};

export type PlanCardActionSlot = {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
};

export type PlanCardLinkSlot = {
  readonly label: string;
  readonly href: string;
  readonly target?: "_blank";
};

export type PlanCardProps = {
  readonly title: string;
  readonly description?: string;
  /** null renders the price-unavailable state; undefined renders no price row. */
  readonly price?: PlanCardPrice | null;
  readonly features?: readonly ReactNode[];
  readonly current?: boolean;
  /** Ready-made reasons this plan cannot be chosen (e.g. "Does not fit: 5 apps instead of 1");
   *  listed on the card and the `cta` is disabled. Empty or omitted = not blocked. */
  readonly blockedReasons?: readonly string[];
  readonly cta?: PlanCardActionSlot;
  /** Link-styled cta (e.g. contact sales); wins over `cta` when both are set. */
  readonly ctaLink?: PlanCardLinkSlot;
  readonly secondaryAction?: PlanCardActionSlot;
  /** compact: one-off purchases (e.g. credit packs) — title+price in one row, no feature emphasis, smaller padding. */
  readonly variant?: "default" | "compact";
  readonly testId?: string;
};

export type PlanGridProps = {
  readonly children: ReactNode;
  readonly testId?: string;
};

export function PlanCard({
  title,
  description,
  price,
  features,
  current = false,
  blockedReasons,
  cta,
  ctaLink,
  secondaryAction,
  variant = "default",
  testId,
}: PlanCardProps): ReactNode {
  const { Card, Button, Link } = usePrimitives();
  const t = useTranslation();
  const compact = variant === "compact";
  const blocked = blockedReasons !== undefined && blockedReasons.length > 0;

  const ctaTestId = testId !== undefined ? `${testId}-cta` : "plan-card-cta";
  const compactBlockedTitle = compact && blocked ? blockedReasons.join("\n") : undefined;

  const footer =
    cta !== undefined || ctaLink !== undefined || secondaryAction !== undefined ? (
      <div className="flex w-full flex-col gap-2">
        {ctaLink !== undefined && !blocked && (
          <Link
            href={ctaLink.href}
            variant="button"
            target={ctaLink.target}
            className="w-full justify-center"
            testId={ctaTestId}
          >
            {ctaLink.label}
          </Link>
        )}
        {ctaLink !== undefined && blocked && (
          <Button
            width="full"
            disabled
            onClick={() => {}}
            title={compactBlockedTitle}
            testId={ctaTestId}
          >
            {ctaLink.label}
          </Button>
        )}
        {ctaLink === undefined && cta !== undefined && (
          <Button
            width="full"
            disabled={blocked || cta.disabled}
            onClick={cta.onClick}
            title={compactBlockedTitle}
            testId={ctaTestId}
          >
            {cta.label}
          </Button>
        )}
        {secondaryAction !== undefined && (
          <Button
            variant="secondary"
            width="full"
            disabled={secondaryAction.disabled}
            onClick={secondaryAction.onClick}
          >
            {secondaryAction.label}
          </Button>
        )}
      </div>
    ) : undefined;

  return (
    <Card
      testId={testId ?? "plan-card"}
      className={cn(current && "border-primary")}
      slots={{ footer }}
    >
      <div className={cn("flex items-start justify-between gap-2", compact && "items-center")}>
        <h2 className={cn("font-semibold", compact ? "text-base" : "text-lg")}>{title}</h2>
        {current && (
          <span
            data-testid={testId !== undefined ? `${testId}-current` : "plan-card-current"}
            className="inline-block rounded-xl bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"
          >
            {t("kumiko.planCard.current")}
          </span>
        )}
      </div>
      {description !== undefined && !compact && (
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      )}
      {blocked && !compact && (
        <ul
          data-testid={testId !== undefined ? `${testId}-blocked` : "plan-card-blocked"}
          className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-destructive"
        >
          {blockedReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {price !== undefined && <PlanCardPriceRow price={price} compact={compact} testId={testId} />}
      {!compact && features !== undefined && features.length > 0 && (
        <ul className="space-y-1 text-sm">
          {features.map((feature, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: features are opaque ReactNode content, callers own key stability
            <li key={index} className="flex gap-2">
              <span aria-hidden="true">✓</span>
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function PlanGrid({ children, testId }: PlanGridProps): ReactNode {
  return (
    <div data-testid={testId} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {children}
    </div>
  );
}

function PlanCardPriceRow({
  price,
  compact,
  testId,
}: {
  readonly price: PlanCardPrice | null;
  readonly compact: boolean;
  readonly testId: string | undefined;
}): ReactNode {
  const t = useTranslation();
  return (
    <div className={cn(compact ? "mt-1" : "mt-1 mb-3")}>
      {price === null ? (
        <span
          data-testid={
            testId !== undefined ? `${testId}-price-unavailable` : "plan-card-price-unavailable"
          }
          className="text-sm text-muted-foreground"
        >
          {t("kumiko.planCard.priceUnavailable")}
        </span>
      ) : (
        <>
          {price.prefix !== undefined && (
            <span className="mr-1 text-sm text-muted-foreground">{price.prefix}</span>
          )}
          <span className="text-2xl font-bold">{price.amount}</span>
          {price.period !== undefined && (
            <span className="ml-1 text-sm text-muted-foreground">{price.period}</span>
          )}
        </>
      )}
      {price?.note !== undefined && (
        <p
          data-testid={testId !== undefined ? `${testId}-price-note` : "plan-card-price-note"}
          className="text-xs text-muted-foreground"
        >
          {price.note}
        </p>
      )}
    </div>
  );
}
