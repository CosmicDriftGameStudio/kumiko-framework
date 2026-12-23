// Record-page options of projectionDetail: tabLabel, writeForm submitWith, narrow-only
// presentation (hideOnNarrow, showOnNarrowOnly, titleOnNarrow, descriptionNarrow, narrowTabs)
// and the mobileSummary phone header.
import { describe, expect, mock, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { PageHeaderSlotProvider, usePageHeaderSlot } from "../layout/page-header-slot.tsx";
import * as testUtils from "./test-utils.tsx";

const { createMockDispatcher, fireEvent, mountScreen, render, screen, waitFor } = testUtils;
type Section = ProjectionDetailScreenDefinition["layout"]["sections"][number];

function renderScreen(
  definition: ProjectionDetailScreenDefinition,
  data: unknown,
  write?: testUtils.MockWriteHandler,
  besideScreen?: ReactNode,
): void {
  const query: testUtils.MockQueryHandler = async () => ({ isSuccess: true, data });
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query, ...(write && { write }) })}>
      <PageHeaderSlotProvider>
        {besideScreen}
        <KumikoScreen
          schema={{ featureName: "shop", entities: {}, screens: [definition] }}
          qn={`shop:screen:${definition.id}`}
          entityId="r1"
        />
      </PageHeaderSlotProvider>
    </DispatcherProvider>,
  );
}

const reviewSection = {
  id: "review",
  tabLabel: "Check",
  kind: "writeForm",
  title: "Decision",
  fieldDefs: { reason: { type: "text", required: true } },
  fields: ["reason"],
  handler: "shop:write:unused",
  submitWith: "approve",
} satisfies Section;
const historySection = { id: "history", tabLabel: "Log", title: "History", fields: ["name"] };

const approval: ProjectionDetailScreenDefinition = {
  id: "approval",
  type: "projectionDetail",
  query: "shop:query:approval",
  layout: { mode: "tabs", narrowTabs: false, sections: [reviewSection, historySection] },
  actions: [
    {
      kind: "writeHandler",
      id: "approve",
      label: "Approve",
      handler: "shop:write:approve",
      payload: { map: { noteId: "id" } },
      showOnTabs: ["review"],
    },
  ],
  footerActions: ["approve"],
};
const withSections = (...sections: Section[]): ProjectionDetailScreenDefinition => ({
  ...approval,
  layout: { ...approval.layout, sections },
});

const record = { id: "r1", name: "Anna" };

const okWrite = () => mock<testUtils.MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
const findTabs = () => screen.findByTestId("kumiko-screen-projection-detail-tabs");

function typeReason(): void {
  const input = screen.getByTestId("field-reason").querySelector("input") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "ok" } });
  fireEvent.click(screen.getByText("Approve"));
}

async function expectApproveWritesReason(write: ReturnType<typeof okWrite>): Promise<void> {
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write).toHaveBeenCalledWith("shop:write:approve", { noteId: "r1", reason: "ok" });
}

describe("writeForm section title", () => {
  test("a record page draws the title as the small uppercase label", async () => {
    renderScreen({ ...approval, layout: { sections: [reviewSection] } }, record);
    const title = await screen.findByTestId("write-form-Decision-title");
    expect(title.className).toContain("uppercase");
  });
});

describe("tabLabel", () => {
  test("names the tab while the section keeps its title", async () => {
    renderScreen(approval, record);
    const tabs = await findTabs();
    expect(tabs.textContent).toContain("Check");
    expect(tabs.textContent).toContain("Log");
    expect(tabs.textContent).not.toContain("Decision");
  });
});

describe("section title on a single-section tab", () => {
  const tabbed = (extra: {
    tabLabel?: string;
    showTitleInTab?: true;
  }): ProjectionDetailScreenDefinition => ({
    id: "profile",
    type: "projectionDetail",
    query: "shop:query:profile",
    layout: {
      mode: "tabs",
      sections: [
        { id: "bound", title: "Bound resources", ...extra, fields: ["name"] },
        { id: "other", title: "Other", fields: ["name"] },
      ],
    },
  });

  test("with tabLabel the section title stays hidden as well", async () => {
    renderScreen(tabbed({ tabLabel: "Resources" }), record);
    expect((await findTabs()).textContent).toContain("Resources");
    expect(screen.queryByText("Bound resources")).toBeNull();
  });

  test("showTitleInTab keeps the section title on the card next to the tab name", async () => {
    renderScreen(tabbed({ tabLabel: "Resources", showTitleInTab: true }), record);
    const tabs = await findTabs();
    expect(tabs.textContent).toContain("Resources");
    expect(tabs.textContent).not.toContain("Bound resources");
    screen.getByText("Bound resources");
  });

  test("without tabLabel the single section title stays hidden behind the tab name", async () => {
    renderScreen(tabbed({}), record);
    expect((await findTabs()).textContent).toContain("Bound resources");
    expect(screen.getAllByText("Bound resources")).toHaveLength(1);
  });
});

describe("narrowTabs: false", () => {
  test("hides the tab strip on the phone, shows other tabs' sections there only", async () => {
    renderScreen(approval, record);
    expect((await findTabs()).closest("[class*='max-sm:hidden']")).not.toBeNull();
    expect(screen.getByText("Anna").closest("[class*='sm:hidden']")).not.toBeNull();
  });
});

describe("writeForm submitWith", () => {
  test("has no submit button of its own", async () => {
    renderScreen(approval, record);
    await screen.findByText("Approve");
    expect(screen.queryByTestId("write-form-section-submit")).toBeNull();
  });

  test("the action writes its payload plus the form values once, after validation", async () => {
    const write = okWrite();
    renderScreen(approval, record, write);
    fireEvent.click(await screen.findByText("Approve"));
    await waitFor(() => expect(screen.queryByText("Approve")).not.toBeNull());
    expect(write).not.toHaveBeenCalled();

    typeReason();
    await expectApproveWritesReason(write);
  });
});

describe("writeForm submitWith payload", () => {
  test("an untouched optional empty field is left out of the write", async () => {
    const write = okWrite();
    const withOptional = withSections(
      {
        ...reviewSection,
        fieldDefs: { ...reviewSection.fieldDefs, note: { type: "text" as const } },
        fields: ["reason", "note"],
      },
      historySection,
    );
    renderScreen(withOptional, { ...record, note: "" }, write);
    await screen.findByTestId("field-reason");
    typeReason();
    await expectApproveWritesReason(write);
  });
});

describe("writeForm hint and badge from the record", () => {
  test("hintField and badge field outside the form show record text, unsubmitted", async () => {
    const write = okWrite();
    const field = {
      field: "reason",
      hintField: "ownCarHint",
      badge: { field: "mileageHint", tone: "warn" as const },
    };
    renderScreen(
      withSections({ ...reviewSection, fields: [field] }, historySection),
      { ...record, ownCarHint: "Skoda Octavia", mileageHint: "Mileage open" },
      write,
    );
    await screen.findByText("Skoda Octavia");
    expect(screen.getByTestId("field-badge-reason").textContent).toContain("Mileage open");
    typeReason();
    await expectApproveWritesReason(write);
  });
});

describe("narrowTabs: false with a hideOnNarrow section of another tab", () => {
  test("it shows neither on the phone nor under the active tab on desktop", async () => {
    renderScreen(withSections(reviewSection, { ...historySection, hideOnNarrow: true }), record);
    await screen.findByText("Approve");
    expect(screen.queryByText("Anna")).toBeNull();
  });
});

describe("writeForm submitWith with a form that is not usable", () => {
  test("a form hidden for the phone still blocks the write with a named field", async () => {
    const write = okWrite();
    const sections = [
      { ...reviewSection, hideOnNarrow: true as const },
      { id: "history", title: "History", fields: ["name"] },
    ];
    renderScreen({ ...approval, layout: { mode: "tabs", sections } }, record, write);
    fireEvent.click(await screen.findByText("Approve"));
    await screen.findByText(/Please check: .*reason/i);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("narrow-only presentation", () => {
  const screenDef: ProjectionDetailScreenDefinition = {
    id: "facts",
    type: "projectionDetail",
    query: "shop:query:facts",
    layout: {
      sections: [
        { title: "Wide only", hideOnNarrow: true, fields: ["name"] },
        { title: "Phone only", showOnNarrowOnly: true, fields: ["name"] },
        {
          title: "Untitled on phone",
          titleOnNarrow: false,
          description: "Long text",
          descriptionNarrow: "Short text",
          fields: [{ field: "name", hideOnNarrow: true }, "city"],
        },
      ],
    },
  };

  test("sections and fields carry the responsive classes", async () => {
    renderScreen(screenDef, { id: "r1", name: "Anna", city: "Ulm" });
    await screen.findByText("Long text");
    const inSection = (text: string): HTMLElement => {
      const found = screen.getAllByText(text).find((el) => el.closest("section") !== null);
      if (found === undefined) throw new Error(`no section element for ${text}`);
      return found;
    };
    expect(inSection("Wide only").closest("[class*='max-sm:hidden']")).not.toBeNull();
    expect(inSection("Phone only").closest("[class*='sm:hidden']")).not.toBeNull();
    const untitled = inSection("Untitled on phone").closest("[data-section-title]");
    expect(untitled?.className).toContain("max-sm:hidden");
    expect(screen.getByText("Long text").className).toContain("max-sm:hidden");
    expect(screen.getByText("Short text").className).toContain("sm:hidden");
    expect(screen.getByText("Ulm").closest("[class*='max-sm:hidden']")).toBeNull();
  });
});

describe("mobileSummary", () => {
  const header = {
    id: "file",
    type: "projectionDetail",
    query: "shop:query:file",
    header: { title: "title", subtitle: "subtitle" },
    layout: { sections: [{ title: "Data", fields: ["name"] }] },
  } as const satisfies ProjectionDetailScreenDefinition;
  const data = { id: "r1", title: "Request", subtitle: "sub line", summary: "AI line", name: "A" };

  test.each([
    ["hides the subtitle on the phone when a mobileSummary is set", "summary", true],
    ["keeps the subtitle without a mobileSummary", undefined, false],
  ])("%s", async (_case, mobileSummary, hidden) => {
    renderScreen({ ...header, ...(mobileSummary && { mobileSummary }) }, data);
    const subtitle = await screen.findByTestId("kumiko-screen-projection-detail-subtitle");
    expect(subtitle.closest("[class*='max-sm:hidden']") !== null).toBe(hidden);
  });
});

describe("photoGrid badgeFirst", () => {
  function renderPhotos(badgeFirst: boolean): void {
    const rows = [
      { id: "p1", file: "f1", label: "Plain one", flag: "" },
      { id: "p2", file: "f2", label: "Flagged", flag: "Blurry" },
      { id: "p3", file: "f3", label: "Plain two", flag: "" },
    ];
    const photos: Section = {
      kind: "relatedList",
      title: "Photos",
      query: "shop:query:photos",
      parentParam: "fileId",
      columns: [{ field: "label", label: "Label" }],
      photoGrid: {
        imageField: "file",
        captionField: "label",
        badgeField: "flag",
        ...(badgeFirst && { badgeFirst: true as const }),
      },
    };
    mountScreen(
      {
        id: "photos",
        type: "projectionDetail",
        query: "shop:query:file",
        layout: { sections: [photos] },
      },
      {
        feature: { featureName: "shop" },
        appFeatures: [],
        entityId: "r1",
        server: {
          query: async (type: string) => ({
            isSuccess: true,
            data: type === "shop:query:photos" ? { rows, nextCursor: null } : { id: "r1" },
          }),
        },
      },
    );
  }

  const captionOrder = (): string[] =>
    ["Plain one", "Flagged", "Plain two"]
      .map((text) => ({ text, node: screen.getByText(text) }))
      .sort((a, b) =>
        a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
      .map(({ text }) => text);

  test("moves badged tiles to the front on a phone only, the DOM order stays", async () => {
    renderPhotos(true);
    await screen.findByText("Flagged");
    expect(captionOrder()).toEqual(["Plain one", "Flagged", "Plain two"]);
    const tileOf = (text: string): string => screen.getByText(text).closest("li")?.className ?? "";
    expect(tileOf("Flagged")).toContain("max-sm:-order-1");
    expect(tileOf("Plain one")).not.toContain("-order-");
  });

  test("keeps the row order without it", async () => {
    renderPhotos(false);
    await screen.findByText("Flagged");
    expect(captionOrder()).toEqual(["Plain one", "Flagged", "Plain two"]);
  });
});

function SlotReader(): ReactNode {
  const slot = usePageHeaderSlot();
  return <output data-testid="slot-narrow">{slot?.narrowRecordTitle ?? "none"}</output>;
}

describe("header.narrowTitle", () => {
  test("reaches the page-header slot translated, next to the record title", async () => {
    const definition: ProjectionDetailScreenDefinition = {
      id: "file",
      type: "projectionDetail",
      query: "shop:query:file",
      header: { title: "title", narrowTitle: "Request" },
      layout: { sections: [{ title: "Data", fields: ["title"] }] },
    };
    renderScreen(definition, { id: "r1", title: "Long request title" }, undefined, <SlotReader />);
    await waitFor(() => expect(screen.getByTestId("slot-narrow").textContent).toBe("Request"));
  });
});
