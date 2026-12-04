import { usePrimitives, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Drawer, Icon, Stack, useActiveScreenId } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { HANDBOOK_KNOWLEDGE_CATALOG_QUERY } from "../constants.ts";
import { type GuideCatalog, guidesForScreen, isProcess, localScreenId } from "./guides-model.ts";
import { useGuideNavigation } from "./guides-navigation.ts";

const PANEL_WIDTH = 380;

export type HandbookHelpActionProps = {
  /** Screen that takes a bug report; it receives the active screen as search param `page`. */
  readonly reportScreen?: string;
};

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
  const { openGuide, openIndex, openScreen } = useGuideNavigation();
  const activeScreenId = useActiveScreenId();
  const localId = activeScreenId === undefined ? undefined : localScreenId(activeScreenId);
  const catalog = useQuery<GuideCatalog>(HANDBOOK_KNOWLEDGE_CATALOG_QUERY, {});
  const pages = catalog.data?.pages ?? [];

  const screenPage =
    localId === undefined
      ? undefined
      : pages.find((page) => page.kind === "screen" && page.id === localId);
  const startingGuides =
    localId === undefined
      ? []
      : guidesForScreen(pages.filter(isProcess), localId, screenPage?.processes);

  const reportProblem = (): void => {
    if (reportScreen === undefined) return;
    const reportedPage = screenPage?.title ?? activeScreenId;
    openScreen(reportScreen, reportedPage === undefined ? undefined : { page: reportedPage });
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
              onClick={() => openGuide(screenPage.id)}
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
                    onClick={() => openGuide(guide.id)}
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
          <Button variant="link" testId="handbook-help-all" onClick={openIndex}>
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
