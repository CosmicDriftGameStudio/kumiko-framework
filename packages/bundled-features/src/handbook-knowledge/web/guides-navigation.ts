import { useNav } from "@cosmicdrift/kumiko-renderer";
import { HandbookKnowledgeScreens } from "../constants.ts";

export function useGuideNavigation(): {
  readonly openGuide: (id: string) => void;
  readonly openIndex: () => void;
  readonly openScreen: (screenId: string, searchParams?: Readonly<Record<string, string>>) => void;
} {
  const nav = useNav();
  return {
    openGuide: (id) =>
      nav.navigate({ screenId: HandbookKnowledgeScreens.guides }, { searchParams: { page: id } }),
    openIndex: () =>
      nav.navigate({ screenId: HandbookKnowledgeScreens.guides }, { searchParams: {} }),
    openScreen: (screenId, searchParams) =>
      nav.navigate({ screenId }, searchParams === undefined ? undefined : { searchParams }),
  };
}
