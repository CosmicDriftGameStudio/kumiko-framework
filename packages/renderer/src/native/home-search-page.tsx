import { type ReactNode, useMemo, useState } from "react";
import { Platform } from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import type { NavTarget } from "../app/nav.tsx";
import type { NavNode } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { AndroidPage, AndroidSearchBar } from "./android-page.tsx";
import { OfflineNoticeProvider } from "./dashboard-offline-notice.tsx";
import { searchHintOf } from "./header-bridge.ts";
import { homeGroupsOf } from "./home-groups.ts";
import type { HomeListTarget } from "./home-lists.ts";
import { RevealRowContext } from "./home-parts.tsx";
import { SearchEmpty, SearchResults, useCrossListSearch } from "./home-search.tsx";
import { HomeSections } from "./home-sections.tsx";

/** Android's full-page search over the start page: the same menu filter and cross-list hits as the sidebar search, on a page of their own. */
export function HomeSearchPage({
  open,
  onClose,
  nodes,
  features,
  lists,
  targets,
  hiddenQualifiedName,
  openTarget,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly nodes: readonly NavNode[];
  readonly features: AppSchema["features"];
  readonly lists: readonly HomeListTarget[];
  readonly targets: ReadonlyMap<string, HomeListTarget>;
  readonly hiddenQualifiedName: string | undefined;
  readonly openTarget: (target: NavTarget) => void;
}): ReactNode {
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const groups = useMemo(
    () => homeGroupsOf(nodes, t, query, hiddenQualifiedName),
    [nodes, t, query, hiddenQualifiedName],
  );
  const { pending, hits } = useCrossListSearch(lists, query);
  const searching = query.trim() !== "";
  const nothingFound = searching && !pending && hits.length === 0 && groups.length === 0;
  const close = (): void => {
    setQuery("");
    onClose();
  };
  return (
    <AndroidPage
      visible={open}
      onClose={close}
      bar={
        <AndroidSearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={searchHintOf(t("kumiko.list.search-placeholder"))}
        />
      }
    >
      {/* The page sits outside the start page's provider: it needs a line of its own. */}
      <OfflineNoticeProvider>
        <RevealRowContext value={undefined}>
          <HomeSections
            dashboard={undefined}
            groups={groups}
            targets={targets}
            sidebar={undefined}
            onNavigate={close}
          />
          {searching ? (
            <SearchResults
              hits={hits}
              features={features}
              onOpen={(target) => {
                close();
                openTarget(target);
              }}
            />
          ) : null}
          {nothingFound ? (
            <SearchEmpty
              label={t("kumiko.list.no-results", { query: query.trim() })}
              hint={t("kumiko.list.no-results.hint")}
            />
          ) : null}
        </RevealRowContext>
      </OfflineNoticeProvider>
    </AndroidPage>
  );
}

/** Android's start page opens the search as a page of its own; the sidebar and iOS keep their inline search. */
export function useSearchPageState(inSidebar: boolean): {
  readonly searchPageOpen: boolean;
  readonly openSearchPage: (() => void) | undefined;
  readonly closeSearchPage: () => void;
} {
  const opensSearchPage = Platform.OS === "android" && !inSidebar;
  const [searchPageOpen, setSearchPageOpen] = useState(false);
  return {
    searchPageOpen,
    openSearchPage: opensSearchPage ? () => setSearchPageOpen(true) : undefined,
    closeSearchPage: () => setSearchPageOpen(false),
  };
}
