import { lastSegment, useNav } from "@cosmicdrift/kumiko-renderer";
import { useWorkspaceIdForScreen } from "@cosmicdrift/kumiko-renderer/web";
import { HandbookKnowledgeScreens } from "../constants.ts";

type SearchParams = Readonly<Record<string, string>>;

// Switches into the workspace that lists the screen, so a link from the help workspace does not
// open a work screen inside it.
export function useGuideNavigation(): {
  readonly openGuide: (id: string) => void;
  readonly openIndex: () => void;
  readonly openScreen: (screenQn: string, searchParams?: SearchParams) => void;
} {
  const nav = useNav();
  const workspaceIdForScreen = useWorkspaceIdForScreen();
  const openScreen = (screenQn: string, searchParams?: SearchParams): void => {
    const workspaceId = workspaceIdForScreen(screenQn);
    nav.navigate(
      { ...(workspaceId !== undefined && { workspaceId }), screenId: lastSegment(screenQn) },
      searchParams === undefined ? undefined : { searchParams },
    );
  };
  return {
    openGuide: (id) => openScreen(HandbookKnowledgeScreens.guides, { page: id }),
    openIndex: () => openScreen(HandbookKnowledgeScreens.guides, {}),
    openScreen,
  };
}
