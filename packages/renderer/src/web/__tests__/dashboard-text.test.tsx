// Text panels: static blocks, blocks from a query and links.
import { describe, expect, spyOn, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type DashboardSetup,
  failure,
  findPanel,
  noPanel,
  type PanelOf,
  panel,
  resetBrowserAfterEach,
  showDashboard,
  text,
} from "./_dashboard-stage.tsx";
import { act, precedes, screen, waitFor, within } from "./test-utils.tsx";

resetBrowserAfterEach();

const Icon = () => <svg data-testid="panel-icon" />;

type Blocks = NonNullable<PanelOf<"text">["blocks"]>;

describe("static blocks", () => {
  const texts = {
    "demo.title": "Getting started",
    "demo.heading": "Step one",
    "demo.body": "Create a key.",
    "demo.strong": "Keep it secret.",
    "demo.item-1": "First item",
    "demo.item-2": "Second item",
    "demo.hint": "Takes a minute.",
  };
  const show = (blocks: Blocks, extra?: Partial<PanelOf<"text">>, setup?: DashboardSetup) => {
    showDashboard(text("help", blocks, extra), {}, { texts, ...setup });
    return panel("help");
  };

  test("title and every block kind render translated, the code verbatim", () => {
    const help = show(
      [
        { kind: "heading", text: "demo.heading" },
        { kind: "paragraph", text: "demo.body" },
        { kind: "paragraph", text: "demo.strong", emphasis: "strong" },
        { kind: "list", items: ["demo.item-1", "demo.item-2"] },
        { kind: "code", code: "curl -H 'x-demo: demo.heading' <url>" },
        { kind: "hint", text: "demo.hint" },
      ],
      { label: "demo.title" },
    );
    within(help).getByText("Getting started");
    within(help).getByRole("heading", { name: "Step one" });
    const paragraphs = [...help.querySelectorAll("[data-block=paragraph]")];
    expect(paragraphs.map((p) => p.textContent)).toEqual(["Create a key.", "Keep it secret."]);
    expect(paragraphs[0]?.className).toContain("text-muted-foreground");
    expect(paragraphs[1]?.className).toContain("font-medium");
    const items = within(help).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["First item", "Second item"]);
    const code = help.querySelector("pre > code");
    expect(code?.textContent).toBe("curl -H 'x-demo: demo.heading' <url>");
    expect(help.querySelector("pre")?.className).toContain("overflow-x-auto");
    expect(help.querySelector("[data-block=hint]")?.textContent).toBe("Takes a minute.");
    expect(help.className).not.toContain("border-l-primary");
  });

  test("a leading lead paragraph is large, with accent bar and bold; no title without label", () => {
    const lead = { kind: "paragraph", text: "**Good morning.** Three.", emphasis: "lead" } as const;
    const help = show([lead]);
    expect(help.querySelector("h2")).toBeNull();
    expect(help.className).toContain("border-l-primary");
    const bold = screen.getByText("Good morning.");
    expect(bold.tagName).toBe("STRONG");
    expect(bold.closest("[data-block=paragraph]")?.className).toContain("text-[17px]");
  });

  test("identical blocks and list entries render once each, no duplicate keys", () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const hint = { kind: "hint", text: "demo.hint" } as const;
      const items = ["demo.item-1", "demo.item-1"];
      const help = show([hint, { ...hint }, { kind: "list", items }]);
      expect(help.querySelectorAll("[data-block=hint]")).toHaveLength(2);
      expect(within(help).getAllByRole("listitem")).toHaveLength(2);
      const messages = consoleError.mock.calls.map(([message]) => String(message));
      expect(messages.filter((message) => message.includes("same key"))).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("an object item draws its icon left of the text, a plain string stays a bullet", () => {
    const done = { text: "Done item", icon: "check-circle", tone: "positive" } as const;
    show([{ kind: "list", items: ["Plain item", done] }]);
    const iconBeside = (label: string) =>
      screen.getByText(label).parentElement?.querySelector("[data-list-item-icon]");
    expect(iconBeside("Done item")?.getAttribute("data-list-item-icon")).toBe("check-circle");
    const plain = screen.getByText("Plain item").closest("li");
    expect(plain?.querySelector("[data-list-item-icon]")).toBeNull();
  });

  test("a panel icon stands before the text", () => {
    const icon = { react: { __component: "panel-icon" } };
    const help = show(
      [{ kind: "paragraph", text: "Text note" }],
      { icon },
      {
        extensions: { "panel-icon": Icon },
      },
    );
    const drawn = within(help).getByTestId("panel-icon");
    expect(precedes(drawn, within(help).getByText("Text note"))).toBe(true);
  });

  test.each([false, true])("a visibleWhen answer of %p decides", async (ok) => {
    const visibleWhen = { query: "demo:query:gate", field: "ok", eq: true };
    const { asked } = showDashboard(text("help", "Help", { visibleWhen }), { gate: { ok } });
    await waitFor(() => expect(asked("gate")).not.toStrictEqual([]));
    await act(async () => {});
    expect(noPanel("help")).toBe(!ok);
  });
});

describe("blocks from a query", () => {
  const fallback: Blocks = [{ kind: "heading", text: "Static help" }];
  const tips = (blocks: Blocks = fallback) =>
    text("tips", blocks, { label: "demo:tips", query: "demo:query:tips" });

  test("static blocks show while the query loads, its blocks replace them", async () => {
    const pending = Promise.withResolvers<object>();
    showDashboard(tips(), { tips: () => pending.promise });
    await screen.findByText("Static help");
    pending.resolve({ blocks: [{ kind: "paragraph", text: "Live tip" }] });
    await screen.findByText("Live tip");
    expect(screen.queryByText("Static help")).toBeNull();
  });

  test.each([
    ["empty", []],
    ["not an array", "nope"],
  ])("an answer that is %s keeps the static blocks", async (_name, blocks) => {
    const { asked } = showDashboard(tips(), { tips: { blocks } });
    await waitFor(() => expect(asked("tips")).toHaveLength(1));
    await act(async () => {});
    screen.getByText("Static help");
  });

  test("texts are translated with params, invalid blocks are dropped", async () => {
    const greeting = { i18nKey: "demo.greeting", i18nParams: { name: "Ada" } };
    const blocks = [
      { kind: "paragraph", text: 42 },
      { kind: "mystery" },
      { kind: "hint", text: greeting },
    ];
    const texts = { "demo.greeting": "Hello {name}" };
    showDashboard(tips(), { tips: { blocks } }, { texts });
    await screen.findByText("Hello Ada");
    expect(screen.queryByText("42")).toBeNull();
  });

  test("without static blocks a failing query shows the panel error", async () => {
    showDashboard(tips([]), { tips: failure });
    await within(await findPanel("tips")).findByText("demo:tips could not be loaded");
  });

  test("a link to a screen the user may not open is hidden", async () => {
    const secret: ScreenDefinition = {
      id: "secret",
      type: "custom",
      renderer: { react: "Secret" },
      access: { roles: ["Admin"] },
    };
    const blocks = [{ kind: "link", text: "Open secret", screen: "secret" }];
    showDashboard(tips(), { tips: { blocks } }, { screens: [secret] });
    await waitFor(() => expect(screen.queryByText("Static help")).toBeNull());
    expect(screen.queryByText("Open secret")).toBeNull();
  });
});

describe("link block", () => {
  const blocks: Blocks = [
    { kind: "link", text: "demo.show-plans", screen: "plans", roles: ["TenantAdmin"] },
    { kind: "link", text: "demo.help", screen: "help" },
  ];
  const texts = { "demo.show-plans": "Tarife ansehen", "demo.help": "Hilfe zum Tarif" };

  test.each<[string, readonly string[] | undefined, string[], string[]]>([
    [
      "a holder of its role",
      ["TenantAdmin"],
      ["Tarife ansehen", "Hilfe zum Tarif"],
      ["/plans", "/help"],
    ],
    ["another role", ["TenantMember"], ["Hilfe zum Tarif"], ["/help"]],
    ["unknown roles", undefined, ["Hilfe zum Tarif"], ["/help"]],
  ])("shows %s: %p the links %p", (_name, roles, shown, hrefs) => {
    showDashboard(text("links", blocks), {}, { roles, texts, locale: "de-DE" });
    const links = screen.getAllByTestId(/^dashboard-text-link-/);
    expect(links.map((link) => link.textContent)).toEqual(shown);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(hrefs);
  });
});
