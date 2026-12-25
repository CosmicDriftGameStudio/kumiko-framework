// @runtime client
// Column-renderer for the prompt-admin list's author column, registered via
// promptStoreClient()'s columnRenderers map — the list itself is the generic
// declarative projectionList renderer, only this cell stays TSX. The keys
// query resolves authorId to a display name server-side (one batched
// tenant:query:members call per page, see resolveAuthorLabels in
// feature.ts) — a per-row client query here would fire once per row with no
// cache. This cell only formats the already-resolved value, same as
// tenant's MemberStatusCell.

import type { ColumnRendererProps } from "@cosmicdrift/kumiko-renderer";
import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

export function PromptAuthorCell({ value }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  return typeof value === "string" ? value : t("prompt-store.admin.author.unknown");
}
