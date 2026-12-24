// Blocks that tell the user what to do next: summary, banner, steps, progress and stepList.

import { describe, expect, test } from "bun:test";
import {
  type DetailOverrides,
  mountDetail,
  order,
  part,
  precedes,
  queryPart,
  type Sections,
  twoTabs,
  withPageHeader,
} from "./_projection-detail-stage.tsx";
import { screen } from "./test-utils.tsx";

const total = [{ field: "total", label: "Total" }];
const notice = { title: "Heads up", text: "Check this" };
const reminder = { id: "s1", title: "Remind", why: "Because", locked: true };
const refresh = { id: "refresh", label: "Refresh order", handler: "shop:write:order:refresh" };
const buttonOf = (label: string) => screen.getByText(label).closest("button");

describe("summary.placement", () => {
  test.each([
    ["stands above the metric band by default", undefined, true],
    ["moves below the metric band with after-metrics", "after-metrics" as const, false],
  ])("%s", async (_name, placement, above) => {
    await mountDetail(
      {
        header: { title: "name" },
        metrics: total,
        summary: { field: "line", ...(placement && { placement }) },
      },
      { record: { ...order, line: "Waiting for payment" }, frame: withPageHeader },
    );
    expect(precedes(part("summary"), part("metrics"))).toBe(above);
    expect(precedes(part("metrics"), part("summary"))).toBe(!above);
  });
});

describe("banner", () => {
  const mountBanner = (
    banner: Omit<NonNullable<DetailOverrides["banner"]>, "field"> = {},
    tone?: string,
  ) =>
    mountDetail(
      { banner: { field: "notice", ...banner } },
      { record: { ...order, notice: { ...notice, tone } } },
    );

  test.each([
    ["warn", /lucide-(triangle-alert|alert-triangle)/],
    ["neutral", /lucide-info/],
    [undefined, /lucide-info/],
    ["ok", /lucide-(circle-check|check-circle)/],
  ])("tone %s draws its icon", async (tone, icon) => {
    await mountBanner({}, tone);
    expect(part("banner").querySelector("svg")?.getAttribute("class")).toMatch(icon);
  });

  test("iconless leaves the tone icon out", async () => {
    await mountBanner({ iconless: true });
    expect(part("banner").textContent).toContain("Heads up");
    expect(part("banner").querySelector("svg")).toBeNull();
  });

  test("takes the screen-form column inset instead of adding its own", async () => {
    await mountBanner();
    expect(part("banner").closest(".overflow-y-auto")?.className).toContain("md:px-6");
    expect(part("banner").closest(".px-6")).toBeNull();
  });

  test.each([true, false])("an action with hideIcon %p", async (hideIcon) => {
    await mountBanner({ actions: [{ ...refresh, ...(hideIcon && { hideIcon }) }] });
    expect(buttonOf("Refresh order")?.querySelector("svg") === null).toBe(hideIcon);
  });

  test("a narrowLabel draws both labels, one per breakpoint", async () => {
    await mountBanner({ actions: [{ ...refresh, narrowLabel: "Refresh" }] });
    screen.getByText("Refresh order");
    screen.getByText("Refresh");
  });
});

describe("steps", () => {
  type Steps = Omit<NonNullable<DetailOverrides["steps"]>, "field">;
  const mountSteps = (steps: Steps = {}, todo: readonly object[] = [reminder]) =>
    mountDetail({ steps: { field: "todo", ...steps } }, { record: { ...order, todo } });

  test("hideIcon holds for both label variants, the reason (i) hides below sm", async () => {
    await mountSteps({
      actions: [{ ...refresh, narrowLabel: "Refresh", hideIcon: true }],
    });
    expect(buttonOf("Refresh order")?.querySelector("svg")).toBeNull();
    expect(buttonOf("Refresh")?.querySelector("svg")).toBeNull();
    expect(document.body.querySelector("span.flex.max-sm\\:hidden button")).not.toBeNull();
  });

  test("whyOpen opens the reason as a box with a bold whyTitle lead-in", async () => {
    await mountSteps({}, [
      { ...reminder, why: "Overdue 14 days.", whyOpen: true, whyTitle: "Rule 10" },
      { id: "s2", title: "Escalate", why: "Two mails unanswered." },
    ]);
    const box = screen.getByTestId("record-step-s1-reason");
    expect(box.textContent).toContain("Overdue 14 days.");
    expect(box.querySelector("b")?.textContent?.trim()).toBe("Rule 10");
    expect(screen.queryByTestId("record-step-s2-reason")).toBeNull();
  });

  test("the reason of a disabled action shows as a line under the button", async () => {
    await mountSteps({
      actions: [
        {
          ...refresh,
          disabled: { field: "locked", eq: true },
          disabledReason: "Confirm the address first",
        },
      ],
    });
    expect(screen.getByTestId("render-edit-action-refresh-disabled-reason").textContent).toBe(
      "Confirm the address first",
    );
  });

  test("moreActionsLabel stands before the further actions", async () => {
    await mountSteps({
      moreActionsLabel: "shop.steps.clarify",
      actions: [refresh, { ...refresh, id: "other", label: "Other" }],
    });
    expect(screen.getByTestId("record-step-s1-more-actions-label").textContent).toContain(
      "shop.steps.clarify",
    );
  });

  test.each([
    ["hides the whole panel while the condition fails", "done", false],
    ["keeps the panel while the condition holds", "active", true],
  ])("visibleWhen %s", async (_name, state, visible) => {
    await mountSteps({ visibleWhen: { field: "state", eq: state } });
    expect(queryPart("steps") !== null).toBe(visible);
  });
});

describe("progress", () => {
  const steps = [
    { id: "placed", label: "Placed", done: true, detail: "21 Aug" },
    { id: "paid", label: "Paid", done: false },
  ];
  const mountProgress = (placement?: "beside-steps", chain: readonly object[] = steps) =>
    mountDetail(
      { steps: { field: "todo" }, progress: { field: "chains", ...(placement && { placement }) } },
      {
        record: {
          ...order,
          todo: [reminder],
          chains: [{ title: "Order", currentIndex: chain.length === 0 ? 0 : 1, steps: chain }],
        },
      },
    );

  test("beside-steps puts steps and a stacked stage list into one 8/4 grid", async () => {
    await mountProgress("beside-steps");
    const progress = screen.getByTestId("record-progress-0");
    expect(part("steps").closest(".lg\\:col-span-8")).not.toBeNull();
    expect(progress.closest(".lg\\:col-span-4")).not.toBeNull();
    expect(screen.getByTestId("record-progress-0-bar").tagName).toBe("OL");
    expect(progress.textContent).toContain("21 Aug");
    expect(screen.queryByTestId("record-progress-0-up-next")).toBeNull();
  });

  test("without the placement the chain keeps its own row and the up-next line", async () => {
    await mountProgress();
    expect(screen.getByTestId("record-progress-0").closest(".lg\\:col-span-4")).toBeNull();
    screen.getByTestId("record-progress-0-up-next");
  });

  test("a chain without steps renders no progress, the steps take the full width", async () => {
    await mountProgress("beside-steps", []);
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
    expect(part("steps").closest(".lg\\:col-span-12")).not.toBeNull();
  });
});

describe("stepList", () => {
  type StepList = Extract<Sections[number], { readonly kind: "stepList" }>;
  const flow = (options: Partial<StepList> = {}): StepList => ({
    id: "setup",
    kind: "stepList",
    title: "Setup",
    field: "flow",
    ...options,
  });
  const mountFlow = (sections: Sections, record: object = {}, tabs = false) =>
    mountDetail(
      { sections, tabs },
      { record: { ...order, flow: [{ title: "Add records" }], ...record } },
    );
  const subtitle = "Three steps to go";

  test.each<[string, Partial<StepList>, object, string, string]>([
    ["titleField replaces the title", { titleField: "line" }, { line: "Rent" }, "Rent", "Setup"],
    ["an empty titleField keeps it", { titleField: "line" }, { line: "" }, "Setup", "Rent"],
    ["a subtitle stands under the title", { subtitle }, {}, subtitle, "Updated today"],
    [
      "subtitleField wins over the subtitle",
      { subtitle, subtitleField: "line" },
      { line: "Updated today" },
      "Updated today",
      subtitle,
    ],
  ])("%s", async (_name, options, record, expected, excluded) => {
    await mountFlow([flow(options)], record);
    const section = screen.getByTestId("step-list-section");
    expect(section.textContent).toContain(expected);
    expect(section.textContent).not.toContain(excluded);
  });

  test("above-tabs stands above the tab strip and is no tab of its own", async () => {
    await mountFlow([flow({ placement: "above-tabs" }), ...twoTabs], {}, true);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Overview", "History"]);
    expect(precedes(screen.getByTestId("step-list-section"), part("tabs"))).toBe(true);
  });

  test("titleOnNarrow false drops the title of the card header on phones", async () => {
    const list = flow({ placement: "above-tabs", titleOnNarrow: false });
    await mountFlow([list, ...twoTabs], {}, true);
    expect(screen.getByRole("heading", { name: "Setup" }).className).toContain("max-sm:hidden");
  });
});
