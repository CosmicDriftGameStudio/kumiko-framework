import { useNav, useQuery } from "@cosmicdrift/kumiko-renderer";
import { ErrorState, LoadingState } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { HANDBOOK_KNOWLEDGE_CATALOG_QUERY } from "../constants.ts";
import { GuideReader } from "./guide-reader.tsx";
import { GuidesIndex } from "./guides-index.tsx";
import type { GuideCatalog } from "./guides-model.ts";

export function HandbookGuidesScreen(): ReactNode {
  const guideId = useNav().searchParams["page"];
  const { data, error, refetch } = useQuery<GuideCatalog>(HANDBOOK_KNOWLEDGE_CATALOG_QUERY, {});
  if (error !== null) return <ErrorState error={error} onRetry={refetch} testId="guides-error" />;
  if (data === null) return <LoadingState />;
  return guideId === undefined || guideId === "" ? (
    <GuidesIndex catalog={data} />
  ) : (
    <GuideReader guideId={guideId} catalog={data} />
  );
}
