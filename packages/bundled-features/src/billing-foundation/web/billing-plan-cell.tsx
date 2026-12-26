import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { cn, type PlanCardProps } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

export type BillingPlanCellProps = Pick<
  PlanCardProps,
  "title" | "description" | "price" | "current" | "blockedReasons" | "cta" | "ctaLink"
> & {
  readonly features: readonly string[];
  /** Only one plan leads; the other buttons stay outlined. */
  readonly leading?: boolean;
  readonly testId: string;
};

/** One plan as a column of the shared plans card. */
export function BillingPlanCell({
  title,
  description,
  price,
  features,
  current = false,
  leading = false,
  blockedReasons = [],
  cta,
  ctaLink,
  testId,
}: BillingPlanCellProps): ReactNode {
  const t = useTranslation();
  const { Button, Heading, Link, Text } = usePrimitives();
  return (
    <article
      aria-label={title}
      className={cn("flex min-w-0 flex-1 flex-col gap-3 px-5 py-5", current && "bg-muted")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading variant="group">{title}</Heading>
        {current && (
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
            {t("kumiko.planCard.current")}
          </span>
        )}
      </div>
      {price === null && (
        <Text variant="muted" testId={`${testId}-price-unavailable`}>
          {t("kumiko.planCard.priceUnavailable")}
        </Text>
      )}
      {price && (
        <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
          {price.prefix !== undefined && <span>{price.prefix}</span>}
          <span className="text-2xl font-bold text-foreground">{price.amount}</span>
          {price.period !== undefined && <span>{price.period}</span>}
        </div>
      )}
      {description !== undefined && <Text variant="muted">{description}</Text>}
      {blockedReasons.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-destructive">
          {blockedReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <ul className="space-y-1.5 text-sm">
        {features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
      {ctaLink !== undefined && (
        <div className="mt-auto pt-2">
          <Link
            href={ctaLink.href}
            variant="button"
            target={ctaLink.target}
            className="w-full justify-center"
            testId={`${testId}-cta`}
          >
            {ctaLink.label}
          </Link>
        </div>
      )}
      {cta !== undefined && (
        <div className="mt-auto pt-2">
          <Button
            variant={leading ? "primary" : "secondary"}
            width="full"
            disabled={blockedReasons.length > 0 || cta.disabled}
            onClick={cta.onClick}
            testId={`${testId}-cta`}
          >
            {cta.label}
          </Button>
        </div>
      )}
    </article>
  );
}
