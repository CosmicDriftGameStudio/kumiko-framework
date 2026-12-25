import type { ExtensionSectionProps } from "@cosmicdrift/kumiko-renderer";
import {
  useLocale,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { EMPTY_VALUE_PLACEHOLDER, type Translate } from "@cosmicdrift/kumiko-renderer/headless";
import { EmptyState } from "@cosmicdrift/kumiko-renderer/web";
import { Database, FileText, Gauge, Hash, Mail, Users } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { CapIconKey, CapUsageWithMeta } from "../types.ts";
import { formatCapAmount, formatCapUsedOfLimit } from "./cap-amount-format.ts";
import { CapUsageBar } from "./cap-usage-bar.tsx";
import { CapOverviewContracts, MY_CAPS_SCREEN_ID } from "./constants.ts";
import { isCapNotIncluded, isCapUsedWithoutAllowance } from "./usage-math.ts";

// Matches CapIconKey (types.ts) 1:1 — extend both together.
const CAP_ICONS: Record<CapIconKey, ComponentType<{ className?: string }>> = {
  file: FileText,
  hash: Hash,
  database: Database,
  users: Users,
  mail: Mail,
  gauge: Gauge,
};

// Narrows `used` only — `percent` can independently be null for an
// unlimited cap (limit: null) even though used is measured.
function isMeasured(cap: CapUsageWithMeta): cap is CapUsageWithMeta & { used: number } {
  return cap.used !== null;
}

// Boundary check: only an array of strings restricts; anything else means no restriction.
function readCapKeys(value: unknown): ReadonlySet<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  return new Set(value.filter((entry): entry is string => typeof entry === "string"));
}

function ViewAllLink(): ReactNode {
  const t = useTranslation();
  const { Link } = usePrimitives();
  const nav = useNav();
  const target = { screenId: MY_CAPS_SCREEN_ID };
  return (
    <Link
      href={nav.hrefFor(target)}
      onPress={() => nav.navigate(target)}
      testId="cap-cards-view-all"
    >
      {t("cap-overview.cards.viewAll")}
    </Link>
  );
}

// One line of the usage box: name, amount and what the thing is.
function CapUsageRow({
  cap,
  footer,
}: {
  readonly cap: CapUsageWithMeta;
  readonly footer?: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Text } = usePrimitives();
  const Icon = cap.icon !== undefined ? CAP_ICONS[cap.icon] : undefined;
  const reached =
    !isCapNotIncluded(cap.limit) && isMeasured(cap) && cap.limit !== null && cap.used >= cap.limit;
  return (
    <div className="flex flex-col gap-1" data-testid="cap-card">
      <div className="flex items-center gap-2">
        {Icon !== undefined && <Icon className="size-4" />}
        <Text>{t(cap.label)}</Text>
      </div>
      <Text>{capAmount(cap, t, locale)}</Text>
      {!isMeasured(cap) && !isCapNotIncluded(cap.limit) && <CapUsageBar usage={cap} />}
      {cap.subLabel !== undefined && (
        <Text variant="muted">{t(cap.subLabel, cap.subLabelParams)}</Text>
      )}
      {reached && <Text variant="error">{t("cap-overview.cards.noneLeft")}</Text>}
      {footer}
    </div>
  );
}

function capAmount(cap: CapUsageWithMeta, t: Translate, locale: string): string {
  if (isCapNotIncluded(cap.limit)) {
    return isCapUsedWithoutAllowance(cap.limit, cap.used)
      ? t("cap-overview.notIncludedButUsed", {
          used: formatCapAmount(cap.used ?? 0, cap.unit, locale),
        })
      : t("cap-overview.notIncluded");
  }
  if (!isMeasured(cap)) return EMPTY_VALUE_PLACEHOLDER;
  if (cap.limit === null) {
    return t("cap-overview.cards.unlimited", {
      used: formatCapAmount(cap.used, cap.unit, locale),
    });
  }
  return formatCapUsedOfLimit(cap.used, cap.limit, cap.unit, locale);
}

export function CapCardsPanel({ filterParams }: ExtensionSectionProps): ReactNode {
  const t = useTranslation();
  const { Banner, Card } = usePrimitives();
  const tenantId =
    typeof filterParams?.["tenantId"] === "string" ? filterParams["tenantId"] : undefined;
  const query = useQuery(
    CapOverviewContracts.capsUsage,
    { ...(tenantId !== undefined && { tenantId }) },
    { live: true },
  );

  if (query.error !== null) {
    return (
      <Banner variant="error" testId="cap-cards-panel-error">
        {query.error.message}
      </Banner>
    );
  }

  const capKeys = readCapKeys(filterParams?.["capKeys"]);
  const allRows = query.data?.rows ?? [];
  const rows = capKeys === undefined ? allRows : allRows.filter((row) => capKeys.has(row.id));

  if (!query.loading && rows.length === 0) {
    return <EmptyState title={t("cap-overview.cards.empty")} testId="cap-cards-panel-empty" />;
  }

  // A single limited card carries the link itself; several share one under the grid.
  const linkInCard = capKeys !== undefined && rows.length === 1;
  return (
    <div className="flex flex-col gap-2">
      <Card className="p-4">
        <div
          // Arbitrary bracket values (grid-cols-[repeat(...)]) never compiled:
          // styles.css's Tailwind v4 @source scan only covers renderer/web/src,
          // renderer/src and samples/**/src (see its comment) — bundled-features
          // isn't scanned, so a class unique to this file has no generated rule
          // and silently no-ops (the grid fell back to one implicit column,
          // stacking every card full-width). Reusing the exact classes
          // dashboard-body.tsx's own panel grid already uses guarantees the
          // rule exists, since that file IS in the scanned surface.
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="cap-cards-panel"
        >
          {query.loading && rows.length === 0 && (
            <div className="text-sm text-muted-foreground">{t("cap-overview.cards.loading")}</div>
          )}
          {rows.map((cap) => (
            <CapUsageRow key={cap.id} cap={cap} footer={linkInCard ? <ViewAllLink /> : undefined} />
          ))}
        </div>
      </Card>
      {capKeys !== undefined && !linkInCard && <ViewAllLink />}
    </div>
  );
}
