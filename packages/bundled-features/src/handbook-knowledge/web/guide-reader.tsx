import {
  useAppFeatures,
  useMutation,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SectionNavLayout,
  Stack,
} from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useMemo, useState } from "react";
import { HANDBOOK_KNOWLEDGE_PAGE_HTML_QUERY } from "../constants.ts";
import { useGuideAreas } from "./guides-areas.ts";
import {
  findScreenQualifiedName,
  type GuideCatalog,
  type GuidePageHtml,
  isProcess,
  withHeadingIds,
} from "./guides-model.ts";
import { useGuideNavigation } from "./guides-navigation.ts";
import { useHandbookHashLinks } from "./use-handbook-hash-links.ts";

const PROSE_CLASS = [
  "max-w-none text-foreground leading-relaxed",
  "[&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold",
  "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold",
  "[&_p]:my-3 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1",
  "[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3",
  "[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse",
  "[&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:text-left",
  "[&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2",
  "[&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
].join(" ");

function StartWithAi({ start }: { readonly start: string }): ReactNode {
  const t = useTranslation();
  const { Button, Banner } = usePrimitives();
  const mutation = useMutation<unknown>(start);
  const [started, setStarted] = useState(false);
  const run = async (): Promise<void> => {
    const result = await mutation.mutate({});
    setStarted(result.isSuccess);
  };
  return (
    <>
      <Button
        variant="primary"
        icon="sparkles"
        testId="guide-start-ai"
        loading={mutation.pending}
        disabled={mutation.pending}
        onClick={run}
      >
        {t("handbook-knowledge:guides.reader.aiStart")}
      </Button>
      {started && (
        <Banner variant="ok" testId="guide-start-ai-done">
          {t("handbook-knowledge:guides.reader.aiStarted")}
        </Banner>
      )}
      {mutation.error !== null && (
        <Banner variant="error" testId="guide-start-ai-failed">
          {t("handbook-knowledge:guides.reader.aiFailed", { reason: mutation.error.message })}
        </Banner>
      )}
    </>
  );
}

function Feedback({
  title,
  reportScreen,
}: {
  readonly title: string;
  readonly reportScreen?: string;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { openScreen } = useGuideNavigation();
  const [thanked, setThanked] = useState(false);
  return (
    <div
      className="mt-10 flex flex-wrap items-center gap-3 border-t border-border pt-6"
      data-testid="guide-feedback"
    >
      <span className="text-muted-foreground">{t("handbook-knowledge:guides.reader.helpful")}</span>
      {thanked ? (
        <span className="text-foreground">{t("handbook-knowledge:guides.reader.thanks")}</span>
      ) : (
        <Button
          variant="secondary"
          size="sm"
          testId="guide-helpful-yes"
          onClick={() => setThanked(true)}
        >
          {t("handbook-knowledge:guides.reader.yes")}
        </Button>
      )}
      {reportScreen !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          testId="guide-helpful-no"
          onClick={() =>
            openScreen(reportScreen, {
              page: t("handbook-knowledge:guides.reader.reportPage", { title }),
            })
          }
        >
          {t("handbook-knowledge:guides.reader.no")}
        </Button>
      )}
    </div>
  );
}

export function GuideReader({
  guideId,
  catalog,
}: {
  readonly guideId: string;
  readonly catalog: GuideCatalog;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const features = useAppFeatures();
  const processes = useMemo(() => catalog.pages.filter(isProcess), [catalog.pages]);
  const { areas } = useGuideAreas(processes);
  const { openGuide, openIndex, openScreen } = useGuideNavigation();
  const { data, error, loading, refetch } = useQuery<GuidePageHtml>(
    HANDBOOK_KNOWLEDGE_PAGE_HTML_QUERY,
    { id: guideId },
  );
  const prepared = useMemo(
    () => (data === null ? undefined : withHeadingIds(data.bodyHtml)),
    [data],
  );
  useHandbookHashLinks({
    currentGuideId: guideId,
    loadedGuideId: data?.id,
    openGuide,
  });

  if (error !== null) {
    return error.code === "not_found" ? (
      <EmptyState title={t("handbook-knowledge:guides.reader.notFound")} testId="guide-not-found" />
    ) : (
      <ErrorState error={error} onRetry={refetch} testId="guide-error" />
    );
  }
  if (loading || data === null || prepared === undefined) return <LoadingState />;

  const areaLabel = areas.find((area) => area.guides.some((guide) => guide.id === data.id));
  const firstScreenId = data.screens[0];
  const firstScreenQn =
    firstScreenId === undefined ? undefined : findScreenQualifiedName(features, firstScreenId);
  const firstScreenTitle = catalog.pages.find(
    (page) => page.kind === "screen" && page.id === firstScreenId,
  )?.title;
  const firstQuestion = data.questions[0];

  return (
    <div className="flex flex-col gap-6 p-6" data-testid="guide-reader">
      <nav
        aria-label={t("handbook-knowledge:guides.reader.breadcrumbLabel")}
        className="flex items-center gap-2 text-sm"
      >
        <Button variant="link" testId="guide-breadcrumb-root" onClick={openIndex}>
          {t("handbook-knowledge:guides.reader.breadcrumb")}
        </Button>
        {areaLabel !== undefined && (
          <>
            <span aria-hidden="true" className="text-muted-foreground">
              ›
            </span>
            <span className="text-muted-foreground">
              {areaLabel.label === ""
                ? t("handbook-knowledge:guides.areas.other")
                : t(areaLabel.label)}
            </span>
          </>
        )}
      </nav>
      <Stack gap="sm">
        <h1 className="text-2xl font-semibold text-foreground">{data.title}</h1>
        {firstQuestion !== undefined && <p className="text-muted-foreground">{firstQuestion}</p>}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          {data.start !== undefined && <StartWithAi start={data.start} />}
          {firstScreenQn !== undefined && firstScreenTitle !== undefined && (
            <Button
              variant="secondary"
              iconEnd="arrow-right"
              testId="guide-do-it-yourself"
              onClick={() => openScreen(firstScreenQn)}
            >
              {t("handbook-knowledge:guides.reader.doItYourself", { screen: firstScreenTitle })}
            </Button>
          )}
        </div>
      </Stack>
      <SectionNavLayout items={prepared.headings} testId="guide-body-layout">
        <div
          className={PROSE_CLASS}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered by renderSafeMarkdown (raw HTML escaped, hrefs allowlisted) from the app's build-time handbook JSON
          dangerouslySetInnerHTML={{ __html: prepared.html }}
        />
        <Feedback
          title={data.title}
          {...(catalog.reportScreen !== undefined && { reportScreen: catalog.reportScreen })}
        />
      </SectionNavLayout>
    </div>
  );
}
