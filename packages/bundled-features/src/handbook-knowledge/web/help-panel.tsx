import {
  lastSegment,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import {
  SidebarPanel,
  Stack,
  useActiveScreenId,
  useWorkspaceIdForScreen,
} from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { HANDBOOK_KNOWLEDGE_CATALOG_QUERY, HandbookKnowledgeScreens } from "../constants.ts";

type HelpPage = {
  readonly id: string;
  readonly kind: "process" | "screen";
  readonly title: string;
  readonly questions: readonly string[];
  readonly screens: readonly string[];
  readonly start?: string;
};

type HelpCatalog = { readonly pages: readonly HelpPage[] };

const SCREEN_SEGMENT = ":screen:";
const PANEL_WIDTH = 360;

export type HandbookHelpActionProps = {
  /** Screen that takes a bug report; it receives the active screen as search param `page`. */
  readonly reportScreen?: string;
};

function localScreenId(qualifiedScreenId: string | undefined): string | undefined {
  if (qualifiedScreenId === undefined) return undefined;
  const at = qualifiedScreenId.indexOf(SCREEN_SEGMENT);
  return at < 0 ? undefined : qualifiedScreenId.slice(at + SCREEN_SEGMENT.length);
}

/** Header button that opens a side panel with the guides for the page on screen. The work
 *  underneath stays open. Hang it into the shell's `topbarActions`. */
export function HandbookHelpAction({ reportScreen }: HandbookHelpActionProps): ReactNode {
  const { Button } = usePrimitives();
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        icon="help-circle"
        pressed={open}
        expanded={open}
        collapseLabel
        testId="handbook-help-button"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        {t("handbook-knowledge:help.button")}
      </Button>
      {open && (
        <HelpPanel
          {...(reportScreen !== undefined && { reportScreen })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function HelpPanel({
  reportScreen,
  onClose,
}: {
  readonly reportScreen?: string;
  readonly onClose: () => void;
}): ReactNode {
  const { Button, Card, Heading, Text, StatusBadge } = usePrimitives();
  const t = useTranslation();
  const nav = useNav();
  const workspaceIdForScreen = useWorkspaceIdForScreen();
  const activeScreenId = useActiveScreenId();
  const localId = localScreenId(activeScreenId);
  const catalog = useQuery<HelpCatalog>(HANDBOOK_KNOWLEDGE_CATALOG_QUERY, {});
  const pages = catalog.data?.pages ?? [];

  const screenPage =
    localId === undefined
      ? undefined
      : pages.find((page) => page.kind === "screen" && page.id === localId);
  const startingGuides =
    localId === undefined
      ? []
      : pages.filter((page) => page.kind === "process" && page.screens.includes(localId));

  const goTo = (
    screenQn: string,
    searchParams: Readonly<Record<string, string>> | undefined,
  ): void => {
    const workspaceId = workspaceIdForScreen(screenQn);
    nav.navigate(
      { ...(workspaceId !== undefined && { workspaceId }), screenId: lastSegment(screenQn) },
      searchParams === undefined ? undefined : { searchParams },
    );
  };
  const openGuides = (page?: string): void =>
    goTo(HandbookKnowledgeScreens.guides, page === undefined ? undefined : { page });
  const reportProblem = (): void => {
    if (reportScreen === undefined) return;
    const reportedPage = screenPage?.title ?? activeScreenId;
    goTo(reportScreen, reportedPage === undefined ? undefined : { page: reportedPage });
  };

  return (
    <SidebarPanel defaultWidth={PANEL_WIDTH} minWidth={PANEL_WIDTH} maxWidth={PANEL_WIDTH}>
      <div
        className="flex h-full flex-col gap-4 overflow-y-auto p-4"
        data-testid="handbook-help-panel"
      >
        <div className="flex items-start justify-between gap-2">
          <Heading variant="section">
            {screenPage === undefined
              ? t("handbook-knowledge:help.titleFallback")
              : t("handbook-knowledge:help.title", { title: screenPage.title })}
          </Heading>
          <Button
            variant="ghost"
            size="icon"
            icon="x"
            ariaLabel={t("handbook-knowledge:help.close")}
            testId="handbook-help-close"
            onClick={onClose}
          />
        </div>
        {screenPage !== undefined && (
          <Button
            variant="link"
            testId="handbook-help-more"
            onClick={() => openGuides(screenPage.id)}
          >
            {t("handbook-knowledge:help.morePage")}
          </Button>
        )}
        <Stack gap="sm">
          <Heading variant="group">{t("handbook-knowledge:help.guidesHeading")}</Heading>
          {startingGuides.length === 0 ? (
            <Text variant="muted">{t("handbook-knowledge:help.noGuides")}</Text>
          ) : (
            startingGuides.map((guide) => (
              <Card key={guide.id}>
                <Button
                  variant="plain"
                  className="flex w-full items-center justify-between gap-2 p-2 text-left"
                  testId={`handbook-help-guide-${guide.id}`}
                  onClick={() => openGuides(guide.id)}
                >
                  <span>{guide.title}</span>
                  {guide.start !== undefined && (
                    <StatusBadge value={t("handbook-knowledge:help.aiPrepares")} />
                  )}
                </Button>
              </Card>
            ))
          )}
        </Stack>
        <div className="mt-auto flex flex-col items-start gap-1">
          <Button variant="link" testId="handbook-help-all" onClick={() => openGuides()}>
            {t("handbook-knowledge:help.allGuides")}
          </Button>
          {reportScreen !== undefined && (
            <Button variant="link" testId="handbook-help-report" onClick={reportProblem}>
              {t("handbook-knowledge:help.reportProblem")}
            </Button>
          )}
        </div>
      </div>
    </SidebarPanel>
  );
}
