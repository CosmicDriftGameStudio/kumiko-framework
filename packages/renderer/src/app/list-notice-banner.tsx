import type { ListNotice } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { Translate } from "../headless/index.ts";
import { usePrimitives } from "../primitives.tsx";
import { dashboardNavigationParts } from "./dashboard-navigation-target.ts";
import { useNav } from "./nav.tsx";

/** The note a list screen declares above its table; one banner for web and native through the Banner primitive. */
export function ListNoticeBanner({
  notice,
  translate,
  padded = true,
}: {
  readonly notice: ListNotice | undefined;
  readonly translate: Translate;
  /** Off where the host already insets its content, like the header of a native list. */
  readonly padded?: boolean;
}): ReactNode {
  const { Banner, Button } = usePrimitives();
  const nav = useNav();
  if (notice === undefined) return null;
  const { link } = notice;
  return (
    <Banner
      padded={padded}
      variant={notice.tone === "warn" ? "warning" : "info"}
      testId="kumiko-list-notice"
      {...(link !== undefined && {
        actionsPlacement: "below" as const,
        actions: (
          <Button
            variant="secondary"
            size="sm"
            testId="kumiko-list-notice-link"
            onClick={() => {
              const { target, options } = dashboardNavigationParts({
                screen: link.screen,
                ...(link.params !== undefined && { params: link.params }),
              });
              nav.navigate(target, options);
            }}
          >
            {translate(link.label)}
          </Button>
        ),
      })}
    >
      {translate(notice.text)}
    </Banner>
  );
}
