import { afterEach, describe, expect, test } from "bun:test";
import type {
  RelatedListToolbarAction,
  TimelineScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { useReportDroppedToolbarActions } = await import("../../app/dropped-toolbar-actions.ts");
const { DroppedToolbarGaps } = await import("../dropped-toolbar-gaps.tsx");
const { NativeEmptyState } = await import("../empty-state.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { NativeTimelineBody } = await import("../timeline-body.tsx");

afterEach(cleanup);

const exportAction: RelatedListToolbarAction = {
  id: "export",
  kind: "exportCsv",
  label: "Export",
  query: "demo:query:export",
};
const downloadAction: RelatedListToolbarAction = {
  id: "download",
  kind: "download",
  label: "Download",
  query: "demo:query:download",
};

function Probe({
  actions,
  saver,
}: {
  readonly actions: readonly RelatedListToolbarAction[];
  readonly saver: boolean;
}) {
  const present = saver ? () => {} : undefined;
  useReportDroppedToolbarActions(actions, { saveTextFile: present, downloadUrl: present });
  return null;
}

function reportsOf(node: React.ReactNode): readonly string[] {
  const collector = createGapCollector();
  render(
    <PrimitivesProvider value={defaultPrimitives}>
      <GapCollectorProvider collector={collector}>{node}</GapCollectorProvider>
    </PrimitivesProvider>,
  );
  return collector.names();
}

describe("native gap reports", () => {
  test("an empty state with an icon reports that the icon is not drawn", () => {
    expect(reportsOf(<NativeEmptyState icon="not-found" title="Nothing" />)).toEqual([
      "EmptyState icon",
    ]);
  });

  test("the timeline body reports the screen as a gap", () => {
    const screen: TimelineScreenDefinition = { type: "timeline", id: "events", lanes: [] };
    expect(reportsOf(<NativeTimelineBody featureName="demo" screen={screen} />)).toEqual([
      "timeline screen",
    ]);
  });

  test("export and download toolbar actions without a file saver report gaps", () => {
    expect(
      reportsOf(
        <DroppedToolbarGaps>
          <Probe actions={[exportAction, downloadAction]} saver={false} />
        </DroppedToolbarGaps>,
      ),
    ).toEqual(["Toolbar download", "Toolbar export"]);
  });

  test("a list with a file saver or without such actions reports nothing", () => {
    expect(
      reportsOf(
        <DroppedToolbarGaps>
          <Probe actions={[exportAction, downloadAction]} saver />
          <Probe actions={[]} saver={false} />
        </DroppedToolbarGaps>,
      ),
    ).toEqual([]);
  });
});
