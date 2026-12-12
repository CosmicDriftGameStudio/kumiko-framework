import type { ReactNode } from "react";
import type { TimelineBodyProps } from "../app/timeline-body.tsx";
import { usePrimitives } from "../primitives.tsx";
import { ReportGap } from "./placeholders.tsx";

export function NativeTimelineBody({ screen }: TimelineBodyProps): ReactNode {
  const { Banner, Text } = usePrimitives();
  return (
    <Banner padded variant="info" testId="kumiko-screen-timeline-placeholder">
      <ReportGap name="timeline screen" />
      <Text>{`Timeline screen ${screen.id} is not available in the app yet.`}</Text>
    </Banner>
  );
}
