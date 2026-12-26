import type { Translate } from "../headless/index.ts";
import { screenFillsHeight } from "../screen-fills-height.ts";
import type { ProjectionDetailScreenWithTarget } from "./projection-detail-states.tsx";

type DetailSections = ProjectionDetailScreenWithTarget["layout"]["sections"];

/** The layout props a projectionDetail hands to RenderEdit, derived from the screen and its active tab. */
export function detailEditLayoutProps(args: {
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly hasTabs: boolean;
  readonly activeSections: DetailSections;
  readonly translate: Translate;
}): {
  readonly footerHint?: string;
  readonly hideSectionTitles?: true;
  readonly recordSections: {
    readonly labelTitles?: true;
    readonly cards?: true;
    readonly omitFirstTitle?: true;
    readonly pageNavigation?: false;
    readonly photosBeside?: true;
  };
  readonly fillScreenHeight?: true;
} {
  const { screen, translate } = args;
  const titles = sectionTitleProps(args);
  return {
    ...(screen.footerHint !== undefined && { footerHint: translate(screen.footerHint) }),
    ...(titles.hideSectionTitles === true && { hideSectionTitles: true as const }),
    recordSections: {
      ...titles.recordSections,
      ...(screen.pageNavigation === false && { pageNavigation: false as const }),
      ...(screen.photosBeside === true && { photosBeside: true as const }),
    },
    ...(screenFillsHeight(screen) && { fillScreenHeight: true as const }),
  };
}

type TitleProps = {
  readonly hideSectionTitles?: true;
  readonly recordSections: {
    readonly labelTitles?: true;
    readonly cards?: true;
    readonly omitFirstTitle?: true;
  };
};

// Cards keep their titles in their own header, so neither the tab-mode hiding nor the label style applies; only the first card drops a title the tab strip already shows.
function sectionTitleProps(args: {
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly hasTabs: boolean;
  readonly activeSections: DetailSections;
}): TitleProps {
  const { screen, hasTabs, activeSections } = args;
  if (screen.layout.sectionStyle === "cards") {
    const first = activeSections[0];
    const tabRepeatsTitle =
      hasTabs &&
      activeSections.every((section) => section.tabLabel === undefined) &&
      first?.showTitleInTab !== true &&
      screen.layout.narrowTabs !== false;
    return {
      recordSections: { cards: true, ...(tabRepeatsTitle && { omitFirstTitle: true as const }) },
    };
  }
  return {
    ...(hasTabs &&
      activeSections.length === 1 &&
      activeSections[0]?.showTitleInTab !== true &&
      screen.layout.narrowTabs !== false && { hideSectionTitles: true as const }),
    recordSections: {
      // A singleton page shows no record, so its sections keep page headings.
      ...(screen.singleton !== true && { labelTitles: true as const }),
      ...(hasTabs &&
        activeSections.length > 1 &&
        activeSections[0]?.tabLabel === undefined && { omitFirstTitle: true as const }),
    },
  };
}
