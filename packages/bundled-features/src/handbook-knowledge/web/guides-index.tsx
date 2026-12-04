import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import {
  EmptyState,
  Icon,
  SectionCard,
  StatusBadge,
  useLastWorkScreenId,
} from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useMemo, useState } from "react";
import { useGuideAreas } from "./guides-areas.ts";
import {
  type GuideCatalog,
  type GuideEntry,
  guidesForScreen,
  isProcess,
  localScreenId,
  OTHER_AREA_KEY,
  searchGuides,
} from "./guides-model.ts";
import { useGuideNavigation } from "./guides-navigation.ts";

const CONTEXT_GUIDE_LIMIT = 4;
const SEARCH_HIT_LIMIT = 8;
const ROW_CLASS =
  "flex w-full items-start justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-accent";

function GuideRow({ guide }: { readonly guide: GuideEntry }): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { openGuide } = useGuideNavigation();
  const firstQuestion = guide.questions[0];
  return (
    <Button
      variant="plain"
      className={ROW_CLASS}
      testId={`guide-row-${guide.id}`}
      onClick={() => openGuide(guide.id)}
    >
      <span className="flex min-w-0 flex-col">
        <span className="font-medium text-foreground">{guide.title}</span>
        {firstQuestion !== undefined && (
          <span className="text-sm text-muted-foreground">{firstQuestion}</span>
        )}
      </span>
      {guide.start !== undefined && (
        <StatusBadge tone="accent">{t("handbook-knowledge:guides.row.aiPrepares")}</StatusBadge>
      )}
    </Button>
  );
}

function GuideList({ guides }: { readonly guides: readonly GuideEntry[] }): ReactNode {
  return (
    <div className="flex flex-col">
      {guides.map((guide) => (
        <GuideRow key={guide.id} guide={guide} />
      ))}
    </div>
  );
}

function LastPageSection({
  catalog,
  processes,
}: {
  readonly catalog: GuideCatalog;
  readonly processes: readonly GuideEntry[];
}): ReactNode {
  const t = useTranslation();
  const lastWorkScreen = useLastWorkScreenId();
  if (lastWorkScreen === undefined) return null;
  const screenId = localScreenId(lastWorkScreen);
  const screenPage = catalog.pages.find((page) => page.kind === "screen" && page.id === screenId);
  const screenTitle = screenPage?.title;
  const matching = guidesForScreen(processes, screenId, screenPage?.processes);
  if (screenTitle === undefined || matching.length === 0) return null;
  return (
    <SectionCard
      testId="guides-last-page"
      title={t("handbook-knowledge:guides.context.title", { screen: screenTitle })}
      subtitle={t("handbook-knowledge:guides.context.total", { count: matching.length })}
    >
      <GuideList guides={matching.slice(0, CONTEXT_GUIDE_LIMIT)} />
    </SectionCard>
  );
}

function AreaTiles({ processes }: { readonly processes: readonly GuideEntry[] }): ReactNode {
  const t = useTranslation();
  const { Button, Card } = usePrimitives();
  const { areas, iconOf } = useGuideAreas(processes);
  const [openAreaKey, setOpenAreaKey] = useState<string | undefined>(undefined);
  const openArea = areas.find((area) => area.key === openAreaKey);
  return (
    <SectionCard
      testId="guides-areas"
      title={t("handbook-knowledge:guides.areas.title", { count: processes.length })}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {areas.map((area) => {
          const icon = iconOf(area.key);
          const label =
            area.key === OTHER_AREA_KEY
              ? t("handbook-knowledge:guides.areas.other")
              : t(area.label);
          return (
            <Card key={area.key}>
              <Button
                variant="plain"
                expanded={area.key === openAreaKey}
                testId={`guides-area-${area.key}`}
                className="flex w-full items-center gap-3 text-left"
                onClick={() => setOpenAreaKey(area.key === openAreaKey ? undefined : area.key)}
              >
                {icon !== undefined && (
                  <Icon name={icon} className="size-5 text-muted-foreground" />
                )}
                <span className="flex flex-col">
                  <span className="font-medium text-foreground">{label}</span>
                  <span className="text-sm text-muted-foreground">
                    {t(
                      area.guides.length === 1
                        ? "handbook-knowledge:guides.areas.count.one"
                        : "handbook-knowledge:guides.areas.count.other",
                      { count: area.guides.length },
                    )}
                  </span>
                </span>
              </Button>
            </Card>
          );
        })}
      </div>
      {openArea !== undefined && <GuideList guides={openArea.guides} />}
    </SectionCard>
  );
}

function AskAndReport({ reportScreen }: { readonly reportScreen?: string }): ReactNode {
  const t = useTranslation();
  const { Button, Card } = usePrimitives();
  const { openScreen } = useGuideNavigation();
  return (
    <div className="flex flex-col gap-3">
      <Card testId="guides-ask">
        <p className="font-medium text-foreground">{t("handbook-knowledge:guides.ask.title")}</p>
        <p className="text-sm text-muted-foreground">{t("handbook-knowledge:guides.ask.text")}</p>
      </Card>
      {reportScreen !== undefined && (
        <Card testId="guides-report">
          <div className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span className="font-medium text-foreground">
                {t("handbook-knowledge:guides.report.title")}
              </span>
              <span className="text-sm text-muted-foreground">
                {t("handbook-knowledge:guides.report.text")}
              </span>
            </span>
            <Button
              variant="secondary"
              testId="guides-report-button"
              onClick={() => openScreen(reportScreen)}
            >
              {t("handbook-knowledge:guides.report.button")}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

export function GuidesIndex({ catalog }: { readonly catalog: GuideCatalog }): ReactNode {
  const t = useTranslation();
  const { Input, Button } = usePrimitives();
  const [query, setQuery] = useState("");
  const [expandedQuery, setExpandedQuery] = useState<string | undefined>(undefined);
  const processes = useMemo(() => catalog.pages.filter(isProcess), [catalog.pages]);
  const searching = query.trim() !== "";
  const hits = searching ? searchGuides(processes, query) : [];
  const showingAllHits = expandedQuery === query || hits.length <= SEARCH_HIT_LIMIT;
  const shownHits = showingAllHits ? hits : hits.slice(0, SEARCH_HIT_LIMIT);
  return (
    <div className="flex flex-col gap-6 p-6" data-testid="guides-index">
      <div className="flex flex-col gap-3">
        <Input
          kind="text"
          id="guides-search"
          name="guides-search"
          testId="guides-search"
          value={query}
          onChange={setQuery}
          placeholder={t("handbook-knowledge:guides.search.placeholder")}
        />
        <div className="flex flex-wrap gap-2">
          {catalog.exampleSearches.map((key) => {
            const text = t(key);
            return (
              <Button
                key={key}
                variant="secondary"
                size="sm"
                testId={`guides-example-${key}`}
                onClick={() => setQuery(text)}
              >
                {text}
              </Button>
            );
          })}
        </div>
      </div>
      {searching ? (
        hits.length === 0 ? (
          <EmptyState
            testId="guides-no-hits"
            title={t("handbook-knowledge:guides.search.emptyTitle")}
            description={t("handbook-knowledge:guides.search.emptyHint")}
          />
        ) : (
          <SectionCard
            testId="guides-hits"
            title={t("handbook-knowledge:guides.search.results", { count: hits.length })}
          >
            <GuideList guides={shownHits} />
            {!showingAllHits && (
              <Button
                variant="link"
                testId="guides-show-all-hits"
                onClick={() => setExpandedQuery(query)}
              >
                {t("handbook-knowledge:guides.search.showAll", { count: hits.length })}
              </Button>
            )}
          </SectionCard>
        )
      ) : (
        <>
          <LastPageSection catalog={catalog} processes={processes} />
          <AreaTiles processes={processes} />
        </>
      )}
      <AskAndReport
        {...(catalog.reportScreen !== undefined && { reportScreen: catalog.reportScreen })}
      />
    </div>
  );
}
