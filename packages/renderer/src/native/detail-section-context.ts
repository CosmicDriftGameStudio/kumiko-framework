import { createContext, useContext } from "react";
import { Platform } from "react-native";
import { useIsWideLayout } from "./layout-helpers.tsx";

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

/** A list stands as an inset group where a detail section page asks for it, on every wide window, where rows on the bare page background are hard to tell from the page, and on Android, whose lists are rounded cards on a tinted page. */
export function useInsetList(): boolean {
  const declared = useContext(InsetListContext);
  const wide = useIsWideLayout();
  return declared || wide || Platform.OS === "android";
}
