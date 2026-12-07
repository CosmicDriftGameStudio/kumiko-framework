import { createContext } from "react";

/** One related-list section of a record detail, shown as a page of its own. */
export type DetailSectionTarget = {
  readonly screenId: string;
  readonly entityId?: string;
  readonly sectionId: string;
  readonly title: string;
};

/** Set by the navigation: pushes the page of a detail section. Absent outside a navigation. */
export const OpenDetailSectionContext = createContext<
  ((target: DetailSectionTarget) => void) | undefined
>(undefined);

/** Set by a detail section page: its list stands in a rounded inset group like the record page's groups. */
export const InsetListContext = createContext(false);
