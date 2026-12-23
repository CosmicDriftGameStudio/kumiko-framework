import { beforeEach, describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { formatPath, NavProvider, parsePath, useNav } from "../../index.ts";
import { KumikoLink, useBrowserNavApi } from "../app/nav.tsx";

describe("parsePath", () => {
  test.each<[string, string, boolean, ReturnType<typeof parsePath>]>([
    ["empty path", "/", false, undefined],
    ["/<screenId>", "/task-list", false, { screenId: "task-list" }],
    [
      "/<screenId>/<entityId>",
      "/task-edit/abc-123",
      false,
      { screenId: "task-edit", entityId: "abc-123" },
    ],
    ["trailing slash is tolerated", "/task-list/", false, { screenId: "task-list" }],
    [
      "additional segments are ignored (no nested routing)",
      "/task-edit/abc-123/extra/segments",
      false,
      { screenId: "task-edit", entityId: "abc-123" },
    ],
    [
      "workspace mode: /<workspaceId>/<screenId>",
      "/admin/task-list",
      true,
      { workspaceId: "admin", screenId: "task-list" },
    ],
    [
      "workspace mode: with entityId",
      "/admin/task-edit/abc-123",
      true,
      { workspaceId: "admin", screenId: "task-edit", entityId: "abc-123" },
    ],
    [
      "workspace mode: without screen → screenId empty (caller resolves Default)",
      "/admin",
      true,
      { workspaceId: "admin", screenId: "" },
    ],
    ["workspace mode: / → undefined too", "/", true, undefined],
  ])("%s (%s)", (_name, path, workspaceMode, expected) => {
    expect(parsePath(path, workspaceMode)).toEqual(expected);
  });
});

describe("formatPath", () => {
  test.each<[Parameters<typeof formatPath>[0], string]>([
    [{ screenId: "task-list" }, "/task-list"],
    [{ screenId: "task-edit", entityId: "abc-123" }, "/task-edit/abc-123"],
    [{ workspaceId: "admin", screenId: "task-list" }, "/admin/task-list"],
    [
      { workspaceId: "dispatch", screenId: "order-edit", entityId: "abc-123" },
      "/dispatch/order-edit/abc-123",
    ],
  ])("%o → %s", (route, path) => {
    expect(formatPath(route)).toBe(path);
  });
});

// Wrapper that calls the web-specific useBrowserNavApi and passes it
// through to a shared NavProvider. This is exactly what
// createKumikoApp does internally.
function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const api = useBrowserNavApi();
  return <NavProvider value={api}>{children}</NavProvider>;
}

const TARGETS = [
  ["go-list", "navigate", { screenId: "task-list" }],
  ["go-edit", "navigate", { screenId: "task-edit", entityId: "xyz" }],
  ["replace-list", "replace", { screenId: "task-list" }],
] as const;

function Probe(): React.ReactElement {
  const nav = useNav();
  return (
    <div>
      <span data-testid="screen-id">{nav.route?.screenId ?? "(none)"}</span>
      <span data-testid="entity-id">{nav.route?.entityId ?? "(none)"}</span>
      {TARGETS.map(([testId, method, target]) => (
        <button key={testId} type="button" data-testid={testId} onClick={() => nav[method](target)}>
          {testId}
        </button>
      ))}
    </div>
  );
}

async function renderInBrowserNav(ui: ReactNode = <Probe />) {
  render(<BrowserNav>{ui}</BrowserNav>);
  await act(async () => {});
}

const textOf = (testId: string) => screen.getByTestId(testId).textContent;
const click = (testId: string) =>
  act(() => {
    fireEvent.click(screen.getByTestId(testId));
  });

describe("useBrowserNavApi + NavProvider", () => {
  beforeEach(() => {
    // jsdom shares window.history between tests, so reset it to /;
    // otherwise routes leak from earlier tests into later ones.
    window.history.replaceState(null, "", "/");
  });

  test("initial route from window.location.pathname", async () => {
    window.history.replaceState(null, "", "/task-list");
    await renderInBrowserNav();
    expect(textOf("screen-id")).toBe("task-list");
    expect(textOf("entity-id")).toBe("(none)");
  });

  test("navigate() aktualisiert location + re-rendert", async () => {
    await renderInBrowserNav();
    expect(textOf("screen-id")).toBe("(none)");
    click("go-edit");
    expect(window.location.pathname).toBe("/task-edit/xyz");
    expect(textOf("screen-id")).toBe("task-edit");
    expect(textOf("entity-id")).toBe("xyz");
  });

  test("replace() updates location without a history entry", async () => {
    await renderInBrowserNav();
    expect(textOf("screen-id")).toBe("(none)");
    const before = window.history.length;
    click("replace-list");
    expect(window.location.pathname).toBe("/task-list");
    expect(textOf("screen-id")).toBe("task-list");
    // Without a history entry, browser Back returns to the origin page instead of the old URL,
    // which the user never chose (mount-time URL fills such as in WorkspaceShell).
    expect(window.history.length).toBe(before);
  });

  test("popstate (Browser-Back) re-rendert die aktuelle Route", async () => {
    await renderInBrowserNav();
    click("go-list");
    expect(textOf("screen-id")).toBe("task-list");

    // jsdom's back() does not always fire popstate synchronously, so simulate the Back button.
    act(() => {
      window.history.replaceState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(textOf("screen-id")).toBe("(none)");
  });
});

describe("KumikoLink", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  const listLink = <KumikoLink to={{ screenId: "task-list" }}>Liste</KumikoLink>;

  test("renders <a> with correct href", async () => {
    await renderInBrowserNav(
      <KumikoLink to={{ screenId: "task-edit", entityId: "xyz" }}>Edit</KumikoLink>,
    );
    const anchor = screen.getByText("Edit") as HTMLAnchorElement;
    expect(anchor.tagName).toBe("A");
    expect(anchor.getAttribute("href")).toBe("/task-edit/xyz");
  });

  test("left-click is intercepted → navigate() instead of full reload", async () => {
    await renderInBrowserNav(listLink);
    act(() => {
      fireEvent.click(screen.getByText("Liste"), { button: 0 });
    });
    expect(window.location.pathname).toBe("/task-list");
  });

  test("meta-click (Cmd/Ctrl) is NOT intercepted — browser opens in new tab", async () => {
    await renderInBrowserNav(listLink);
    const anchor = screen.getByText("Liste") as HTMLAnchorElement;
    let kumikoLinkPreventedDefault: boolean | undefined;
    const observer = (e: Event) => {
      kumikoLinkPreventedDefault = e.defaultPrevented;
      e.preventDefault(); // silence jsdom nav
    };
    anchor.addEventListener("click", observer);
    try {
      act(() => {
        anchor.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true }),
        );
      });
    } finally {
      anchor.removeEventListener("click", observer);
    }
    expect(kumikoLinkPreventedDefault).toBe(false);
  });
});
