import {
  lastSegment,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import {
  Drawer,
  Icon,
  Stack,
  useActiveScreenId,
  useWorkspaceIdForScreen,
} from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { HANDBOOK_KNOWLEDGE_CATALOG_QUERY, HandbookKnowledgeScreens } from "../constants.ts";
import { guidesForScreen, isProcess } from "./guides-model.ts";

type HelpPage = {
  readonly id: string;
  readonly kind: "process" | "screen";
  readonly title: string;
  readonly questions: readonly string[];
  readonly screens: readonly string[];
  readonly start?: string;
  readonly processes?: readonly string[];
};

type HelpCatalog = { readonly pages: readonly HelpPage[] };

const SCREEN_SEGMENT = ":screen:";
const PANEL_WIDTH = 380;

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
  const { Button, Heading, Text, StatusBadge } = usePrimitives();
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
      : guidesForScreen(pages.filter(isProcess), localId, screenPage?.processes);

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
    <Drawer
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      modal={false}
      belowHeader
      width={PANEL_WIDTH}
      testId="handbook-help-panel"
      fillBody
      title={
        screenPage === undefined
          ? t("handbook-knowledge:help.titleFallback")
          : t("handbook-knowledge:help.title", { title: screenPage.title })
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
        {screenPage !== undefined && (
          <div className="flex justify-start">
            <Button
              variant="link"
              testId="handbook-help-more"
              onClick={() => openGuides(screenPage.id)}
            >
              {t("handbook-knowledge:help.morePage")}
            </Button>
          </div>
        )}
        <Stack gap="sm">
          <Heading variant="group">{t("handbook-knowledge:help.guidesHeading")}</Heading>
          {startingGuides.length === 0 ? (
            <Text variant="muted">{t("handbook-knowledge:help.noGuides")}</Text>
          ) : (
            <ul className="flex flex-col divide-y divide-border border-y border-border">
              {startingGuides.map((guide) => (
                <li key={guide.id}>
                  <Button
                    variant="plain"
                    className="flex w-full items-center gap-2 py-2 text-left hover:bg-accent"
                    testId={`handbook-help-guide-${guide.id}`}
                    onClick={() => openGuides(guide.id)}
                  >
                    <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                      {guide.title}
                    </span>
                    {guide.start !== undefined && (
                      <StatusBadge value={t("handbook-knowledge:help.aiPrepares")} />
                    )}
                    <Icon name="chevron-right" className="size-4 text-muted-foreground" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Stack>
        <div className="mt-auto flex flex-col items-start gap-1 pt-2">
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
    </Drawer>
  );
}
