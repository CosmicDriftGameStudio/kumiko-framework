// The one view for a mailed link that cannot be used any more: what happened and the way on.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { AuthCard } from "./auth-form-primitives.tsx";

export function LinkUnusable({
  title,
  reason,
  actionLabel,
  actionHref,
}: {
  readonly title?: string | undefined;
  readonly reason: string;
  readonly actionLabel: string;
  readonly actionHref: string;
}): ReactNode {
  const t = useTranslation();
  const { Link } = usePrimitives();
  return (
    <AuthCard title={title ?? t("auth.linkUnusable.title")}>
      <p className="text-sm text-muted-foreground">{reason}</p>
      <Link href={actionHref} variant="button">
        {actionLabel}
      </Link>
    </AuthCard>
  );
}
