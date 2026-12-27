import { TemplateResolverQueries } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import {
  useLocale,
  useNav,
  useQuery,
  useTranslation,
  useUserRoles,
} from "@cosmicdrift/kumiko-renderer";
import { LoadingState } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useRef, useState } from "react";
import { DEFAULT_TEMPLATE_LOCALES } from "./constants.ts";
import { defaultLocaleOf } from "./editor-locale.ts";
import { MailEditorBody } from "./mail-editor-body.tsx";
import type { TemplateRowSummary, TemplateRowView } from "./mail-types.ts";
import type { OverviewRowView } from "./overview-row.ts";
import { useOverviewRows } from "./use-overview-rows.ts";
import { sendOccasion, templateTitle } from "./used-by-label.ts";

function fallbackLocaleOf(locale: string, rowLocales: readonly string[]): string | null {
  const others = rowLocales.filter((candidate) => candidate !== locale);
  const preferred = DEFAULT_TEMPLATE_LOCALES[0];
  return (preferred !== undefined && others.includes(preferred) ? preferred : others[0]) ?? null;
}

function shownSummaryOf(
  summaries: readonly TemplateRowSummary[],
  slug: string,
  isSystemAdmin: boolean,
): TemplateRowSummary | null {
  const ofSlug = summaries.filter((summary) => summary.slug === slug);
  const tenant = ofSlug.find((summary) => summary.scope === "tenant");
  const system = ofSlug.find((summary) => summary.scope === "system");
  return (isSystemAdmin ? system : (tenant ?? system)) ?? null;
}

function MailEditorData({
  slug,
  locale,
  locales,
  overviewRow,
  isSystemAdmin,
  onLocaleChange,
  refreshOverview,
  moreOpen,
  onMoreOpenChange,
}: {
  readonly slug: string;
  readonly locale: string;
  readonly locales: readonly string[];
  readonly overviewRow: OverviewRowView | null;
  readonly isSystemAdmin: boolean;
  readonly onLocaleChange: (locale: string) => void;
  readonly refreshOverview: () => Promise<void>;
  readonly moreOpen: boolean;
  readonly onMoreOpenChange: (open: boolean) => void;
}): ReactNode {
  const t = useTranslation();
  const [generation, setGeneration] = useState(0);
  const held = useRef<{ readonly row: TemplateRowView | null } | null>(null);
  const list = useQuery<readonly TemplateRowSummary[]>(TemplateResolverQueries.list, {
    kind: "mail",
    locale,
    includeSystem: true,
  });
  const shown = shownSummaryOf(list.data ?? [], slug, isSystemAdmin);
  const stored = useQuery<TemplateRowView | null>(
    TemplateResolverQueries.findById,
    { id: shown?.id ?? "" },
    { enabled: shown !== null },
  );
  const fresh = stored.data !== null && stored.data.id === shown?.id ? stored.data : null;
  // A new row id arrives in two answers (list, then row): keep the last one, null included, meanwhile.
  if (list.data !== null && (shown === null || fresh !== null)) held.current = { row: fresh };
  if (held.current === null) return <LoadingState />;
  const { row } = held.current;

  const refetchAll = async (): Promise<void> => {
    await Promise.all([list.refetch(), refreshOverview()]);
    await stored.refetch();
  };
  const reload = async (): Promise<void> => {
    await refetchAll();
    // The remounted editor reads its draft from the row, so it must not get the held one.
    held.current = null;
    setGeneration((current) => current + 1);
  };
  return (
    <MailEditorBody
      key={generation}
      slug={slug}
      locale={locale}
      locales={locales}
      title={overviewRow === null ? slug : templateTitle(t, overviewRow)}
      occasion={overviewRow === null ? null : sendOccasion(t, overviewRow)}
      moreOpen={moreOpen}
      onMoreOpenChange={onMoreOpenChange}
      isSystemAdmin={isSystemAdmin}
      row={row}
      systemVersion={overviewRow?.systemVersion ?? null}
      fallbackLocale={fallbackLocaleOf(locale, overviewRow?.locales ?? [])}
      onLocaleChange={onLocaleChange}
      onSaved={refetchAll}
      onReload={reload}
      onRefreshRow={stored.refetch}
    />
  );
}

export function MailEditor({ appLocales }: { readonly appLocales: readonly string[] }): ReactNode {
  const nav = useNav();
  const roles = useUserRoles();
  const uiLocale = useLocale().locale();
  const slug = nav.searchParams["slug"] ?? "";
  const overview = useOverviewRows("mail", slug);
  const [picked, setPicked] = useState<string | null>(nav.searchParams["locale"] ?? null);
  // The editor below remounts on reset, copy and language switch; the section stays open across that.
  const [moreOpen, setMoreOpen] = useState(false);
  if (!overview.loaded) return <LoadingState />;
  const overviewRow = overview.rows.find((candidate) => candidate.slug === slug) ?? null;
  const rowLocales = overviewRow?.locales ?? [];
  const locale = picked ?? defaultLocaleOf(uiLocale, appLocales, rowLocales);
  const locales = [...new Set([...appLocales, ...rowLocales])];
  return (
    <MailEditorData
      key={`${slug}|${locale}`}
      slug={slug}
      locale={locale}
      locales={locales}
      overviewRow={overviewRow}
      isSystemAdmin={roles?.includes("SystemAdmin") === true}
      onLocaleChange={setPicked}
      refreshOverview={overview.refetch}
      moreOpen={moreOpen}
      onMoreOpenChange={setMoreOpen}
    />
  );
}
