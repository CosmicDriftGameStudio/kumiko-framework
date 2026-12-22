import type { ReactNode } from "react";
import { useAdoptLinkFilters } from "../hooks/use-adopt-link-filters.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";

/** Mounts a list only once a link's filter params sit in its own filter keys, so its first query is already filtered. */
export function LinkFilterGate({
  screenId,
  filterFields,
  children,
}: {
  readonly screenId: string;
  readonly filterFields: readonly string[];
  readonly children: ReactNode;
}): ReactNode {
  const { pending } = useAdoptLinkFilters(screenId, filterFields);
  return pending ? (
    <ScreenStateFrame>
      <QueryLoadingBanner />
    </ScreenStateFrame>
  ) : (
    children
  );
}
