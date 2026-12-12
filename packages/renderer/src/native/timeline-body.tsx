import type { ReactNode } from "react";
import type { TimelineBodyProps } from "../app/timeline-body.tsx";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { ReportGap } from "./placeholders.tsx";

export function NativeTimelineBody(_props: TimelineBodyProps): ReactNode {
  const { Banner, Text } = usePrimitives();
  const t = useTranslation();
  return (
    <Banner padded variant="info" testId="kumiko-screen-timeline-placeholder">
      <ReportGap name="timeline screen" />
      <Text>{`${t("kumiko.native.webOnly.title")} ${t("kumiko.native.webOnly.body")}`}</Text>
    </Banner>
  );
}
