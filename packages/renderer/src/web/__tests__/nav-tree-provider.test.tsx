// NavTree nodes from a provider: lazy children, live refresh, and the actions (+, edit) of a node,
// which either link to a screen or dispatch a target.
import { afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from "bun:test";
import type { TargetRef, TreeAction, TreeNode } from "@cosmicdrift/kumiko-framework/engine";
import { act } from "@testing-library/react";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { LiveEventSubscriber } from "../../index.ts";
import { createStaticLocaleResolver, LiveEventsProvider, LocaleProvider } from "../../index.ts";
import { setDispatchListener } from "../layout/target-resolver-stub.tsx";
import {
  contentSchema,
  mountProvided,
  type Navs,
  pageLeaf,
  providerOf,
  schemaOf,
  search,
  shown,
  toggle,
} from "./_nav-tree-stage.tsx";
import { fireEvent, screen } from "./test-utils.tsx";

let dispatched: TargetRef[];
let restoreDispatch: () => void;
beforeEach(() => {
  dispatched = [];
  restoreDispatch = setDispatchListener((target) => dispatched.push(target));
});
afterEach(() => restoreDispatch());

describe("NavTree provider children", () => {
  test("load lazily and show at once", async () => {
    await mountProvided({ nodes: () => [pageLeaf("apex"), pageLeaf("hero")] });
    expect(shown("Content", "apex", "hero")).toEqual(["Content", "apex", "hero"]);
  });

  test("without a registered provider the section shows the translated error", async () => {
    await mountProvided({ provider: null });
    screen.getByText("Could not load this section.");
  });

  test("before the first emit the section shows the translated loading line", async () => {
    await mountProvided({ provider: () => () => () => {} });
    screen.getByText("Loading…");
  });

  describe("with a labelKey", () => {
    const legal = { label: "legal", labelKey: "cms.folder.legal", children: [pageLeaf("imprint")] };
    const marketing = {
      label: "Marketing",
      labelKey: "cms.folder.x",
      children: [pageLeaf("hero")],
    };
    const mountTranslated = (nodes: readonly TreeNode[]) =>
      mountProvided({
        nodes: () => nodes,
        frame: (tree) => (
          <LocaleProvider
            resolver={createStaticLocaleResolver()}
            fallbackBundles={[{ en: { "cms.folder.legal": "Legal notices" } }]}
          >
            {tree}
          </LocaleProvider>
        ),
      });

    test("the translation shows, or the label when no bundle has the key", async () => {
      await mountTranslated([legal, marketing]);
      expect(shown("Legal notices", "legal", "Marketing")).toEqual(["Legal notices", "Marketing"]);
    });

    test("the search finds a node by its translation", async () => {
      await mountTranslated([legal, marketing]);
      search("notices");
      expect(shown("Legal notices", "Marketing")).toEqual(["Legal notices"]);
    });
  });

  test("a folder shows folder-open when expanded, folder when collapsed", async () => {
    const folder = { label: "page", icon: "folder", children: [pageLeaf("hero")] };
    const { container } = await mountProvided({ nodes: () => [folder] });
    const folderIcons = () =>
      [".lucide-folder-open", ".lucide-folder"].map(
        (icon) => container.querySelectorAll(icon).length,
      );
    expect(folderIcons()).toEqual([1, 0]);
    toggle("page");
    expect(folderIcons()).toEqual([0, 1]);
  });
});

describe("NavTree live refresh of provider children", () => {
  function liveEvents() {
    const listeners = new Map<string, Set<() => void>>();
    const subscribe: LiveEventSubscriber = (entity, callback) => {
      const set = listeners.get(entity) ?? new Set();
      // NavTree ignores the event argument, the cast only bridges the signatures.
      set.add(callback as () => void);
      listeners.set(entity, set);
      return () => {
        set.delete(callback as () => void);
      };
    };
    async function fireAndFlush(times = 1) {
      jest.useFakeTimers();
      try {
        await act(async () => {
          for (let fired = 0; fired < times; fired++) {
            for (const listener of listeners.get("text-block") ?? []) listener();
          }
          jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
        });
      } finally {
        jest.useRealTimers();
      }
    }
    return { subscribe, fireAndFlush };
  }

  test("an event of the provider's entity shows newly created nodes", async () => {
    let pages = ["apex", "hero"];
    const live = liveEvents();
    await mountProvided({
      nodes: () => pages.map(pageLeaf),
      frame: (tree) => <LiveEventsProvider value={live.subscribe}>{tree}</LiveEventsProvider>,
    });
    expect(shown("apex", "pricing")).toEqual(["apex"]);
    pages = ["apex", "hero", "pricing"];
    await live.fireAndFlush();
    expect(shown("apex", "pricing")).toEqual(["apex", "pricing"]);
  });

  test("a burst subscribes once again, the old subscription ends, unmount leaves none", async () => {
    let subscribed = 0;
    let ended = 0;
    const provider = providerOf(
      () => {
        subscribed += 1;
        return [pageLeaf("apex")];
      },
      () => {
        ended += 1;
      },
    );
    const live = liveEvents();
    const view = await mountProvided({
      provider,
      frame: (tree) => <LiveEventsProvider value={live.subscribe}>{tree}</LiveEventsProvider>,
    });
    // Differences instead of fixed counts stay robust against StrictMode double mounting.
    expect(subscribed - ended).toBe(1);

    const before = subscribed;
    await live.fireAndFlush(5);
    expect(subscribed).toBe(before + 1);
    expect(subscribed - ended).toBe(1);
    screen.getByText("apex");

    await act(async () => view.unmount());
    expect(subscribed - ended).toBe(0);
  });
});

describe("NavTree node actions", () => {
  let warn: Mock<typeof console.warn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  const createTarget = { featureId: "cms", action: "create", args: { folder: "" } };
  const newPage = { icon: "plus", label: "New page" } as const;
  const newPageByTarget = { ...newPage, target: createTarget };
  const newPageByScreen = { ...newPage, screen: "cms:screen:new-page" };
  const hero = (extra: Partial<Navs[number]>) =>
    schemaOf([{ id: "hero", label: "Hero", ...extra }]);
  const heroWithAction = (action: object) => hero({ actions: [action as TreeAction] });

  test("createAction with a target is a button that dispatches it", async () => {
    await mountProvided({ schema: contentSchema({ createAction: newPageByTarget }) });
    fireEvent.click(screen.getByRole("button", { name: "New page" }));
    expect(dispatched).toEqual([createTarget]);
  });

  test("a node with a target dispatches it on click instead of linking", async () => {
    const target = { featureId: "cms", action: "edit", args: { slug: "hero" } };
    await mountProvided({ schema: hero({ target }) });
    fireEvent.click(screen.getByText("Hero"));
    expect(dispatched).toEqual([target]);
  });

  test.each([
    ["createAction", contentSchema({ createAction: newPageByScreen }), "New page", "/new-page"],
    [
      "actions[] entry",
      heroWithAction({ icon: "edit", label: "Edit hero", screen: "cms:screen:hero" }),
      "Edit hero",
      "/hero",
    ],
  ])("%s with a screen links to it, no dispatch", async (_name, schema, name, href) => {
    await mountProvided({ schema });
    const anchor = screen.getByRole("link", { name });
    expect(anchor.getAttribute("href")).toBe(href);
    fireEvent.click(anchor);
    expect(dispatched).toEqual([]);
  });

  // Boot validates screen XOR target, but a schema handed straight to NavTree (or a node emitted by
  // a provider) bypasses that: no dead button, one warning.
  test.each([
    ["neither screen nor target: dropped", {}, 0, "Edit hero"],
    [
      "both: the link wins",
      { screen: "cms:screen:hero-edit", target: createTarget },
      1,
      'both "screen" and "target"',
    ],
  ])("an action with %s, with one warning", async (_name, destination, links, message) => {
    await mountProvided({
      schema: heroWithAction({ icon: "edit", label: "Edit hero", ...destination }),
    });
    expect(screen.queryAllByRole("link", { name: "Edit hero" })).toHaveLength(links);
    expect(screen.queryByRole("button", { name: "Edit hero" })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("Edit hero");
    expect(warn.mock.calls[0]?.[0]).toContain(message);
  });

  // The actions clear the collapse chevron via `right-7`; only a node without one may use `right-1`.
  test.each([
    ["with chevron", contentSchema({ createAction: newPageByTarget }), "right-7", "right-1"],
    ["without", hero({ screen: "hero", createAction: newPageByTarget }), "right-1", "right-7"],
  ])("position on a node %s", async (_name, schema, spacing, otherSpacing) => {
    await mountProvided({ schema });
    const actions = screen.getByRole("button", { name: "New page" }).parentElement;
    expect(actions?.className).toContain(spacing);
    expect(actions?.className).not.toContain(otherSpacing);
  });
});
