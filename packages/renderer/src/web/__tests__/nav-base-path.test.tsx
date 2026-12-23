//
// useBrowserNavApi({ basePath }) — The read path strips the prefix before
// parsePath; the write path prepends it before pushState/replaceState/hrefFor.
// URLs outside basePath produce route=undefined without an automatic redirect.
//
// This file is also the working recipe for basePath: every use case where an
// app author mounts an app under a prefix (an admin area under /admin, an
// embedded app under /embed, or workspace routing under a prefix) is exercised
// here with example URLs.

import { beforeEach, describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { NavProvider, useNav } from "../../index.ts";
import { KumikoLink, useBrowserNavApi } from "../app/nav.tsx";

type NavOptions = NonNullable<Parameters<typeof useBrowserNavApi>[0]>;

function BrowserNav({
  options,
  children,
}: {
  readonly options: NavOptions;
  readonly children: ReactNode;
}): ReactNode {
  const api = useBrowserNavApi(options);
  return <NavProvider value={api}>{children}</NavProvider>;
}

function renderNav(ui: ReactNode, options: NavOptions = { basePath: "/admin" }) {
  return render(<BrowserNav options={options}>{ui}</BrowserNav>);
}

function openUrl(url: string) {
  window.history.replaceState(null, "", url);
}

// Browser back/forward: the URL changes underneath the app, then popstate fires.
function popstateTo(url: string) {
  act(() => {
    openUrl(url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

const text = (testId: string) => screen.getByTestId(testId).textContent;

function click(testId: string) {
  act(() => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

function Probe(): React.ReactElement {
  const nav = useNav();
  return (
    <div>
      <span data-testid="screen-id">{nav.route?.screenId ?? "(none)"}</span>
      <span data-testid="entity-id">{nav.route?.entityId ?? "(none)"}</span>
      <span data-testid="route-defined">{nav.route === undefined ? "out" : "in"}</span>
      <span data-testid="href-list">{nav.hrefFor({ screenId: "task-list" })}</span>
      <button
        type="button"
        data-testid="go-list"
        onClick={() => nav.navigate({ screenId: "task-list" })}
      >
        go-list
      </button>
      <button
        type="button"
        data-testid="go-edit"
        onClick={() => nav.navigate({ screenId: "task-edit", entityId: "xyz" })}
      >
        go-edit
      </button>
      <button
        type="button"
        data-testid="replace-list"
        onClick={() => nav.replace({ screenId: "task-list" })}
      >
        replace-list
      </button>
    </div>
  );
}

beforeEach(() => {
  openUrl("/");
});

describe("useBrowserNavApi({ basePath: '/admin' })", () => {
  test("Read: URL '/admin/task-list' → in-app route screenId='task-list'", () => {
    openUrl("/admin/task-list");
    renderNav(<Probe />);
    expect(text("screen-id")).toBe("task-list");
    expect(text("route-defined")).toBe("in");
  });

  test("Read: URL '/admin' (exact basePath) → in-app route undefined (Root, no screen)", () => {
    openUrl("/admin");
    renderNav(<Probe />);
    // The empty path is in-app but no route, so only screen-id can tell this apart.
    expect(text("screen-id")).toBe("(none)");
  });

  test("Read: URL '/marketing/foo' (outside basePath) → route=undefined, App renders Out-State", () => {
    openUrl("/marketing/foo");
    renderNav(<Probe />);
    expect(text("route-defined")).toBe("out");
    expect(text("screen-id")).toBe("(none)");
  });

  test("Write: navigate({ screenId: 'task-list' }) → URL '/admin/task-list'", () => {
    renderNav(<Probe />);
    click("go-list");
    expect(window.location.pathname).toBe("/admin/task-list");
    expect(text("screen-id")).toBe("task-list");
  });

  test("Write: navigate with entityId → '/admin/task-edit/xyz'", () => {
    renderNav(<Probe />);
    click("go-edit");
    expect(window.location.pathname).toBe("/admin/task-edit/xyz");
    expect(text("screen-id")).toBe("task-edit");
    expect(text("entity-id")).toBe("xyz");
  });

  test("Write: replace behaves symmetrically", () => {
    renderNav(<Probe />);
    click("replace-list");
    expect(window.location.pathname).toBe("/admin/task-list");
  });

  test("hrefFor: KumikoLink renders an anchor with prepended basePath", () => {
    renderNav(<KumikoLink to={{ screenId: "task-list" }}>Liste</KumikoLink>);
    expect(screen.getByText("Liste").getAttribute("href")).toBe("/admin/task-list");
  });

  test("hrefFor in Probe: in-app route → with basePath prefix", () => {
    renderNav(<Probe />);
    expect(text("href-list")).toBe("/admin/task-list");
  });

  test("Round-trip: navigate from '/admin/task-edit/xyz' to '/task-list' → '/admin/task-list'", () => {
    openUrl("/admin/task-edit/xyz");
    renderNav(<Probe />);
    expect(text("screen-id")).toBe("task-edit");
    click("go-list");
    expect(window.location.pathname).toBe("/admin/task-list");
    expect(text("screen-id")).toBe("task-list");
  });
});

describe("useBrowserNavApi (basePath-Edge-Cases via API)", () => {
  test.each<[string, string]>([
    ["basePath with trailing slash is normalized", "/admin/"],
    ["basePath without leading slash is normalized", "admin"],
  ])("%s", (_name, basePath) => {
    openUrl("/admin/task-list");
    renderNav(<Probe />, { basePath });
    expect(text("screen-id")).toBe("task-list");
  });

  test("basePath='/' behaves like no basePath", () => {
    openUrl("/task-list");
    renderNav(<Probe />, { basePath: "/" });
    expect(text("screen-id")).toBe("task-list");
    click("go-edit");
    expect(window.location.pathname).toBe("/task-edit/xyz");
  });

  test("Prefix but not a match: '/administrator' does NOT MATCH '/admin'", () => {
    // The strict segment boundary '/admin/' prevents this false positive.
    openUrl("/administrator/dashboard");
    renderNav(<Probe />);
    expect(text("route-defined")).toBe("out");
  });
});

describe("useBrowserNavApi({ basePath }) — Browser-History-Integration", () => {
  test("popstate (Browser Back) re-renders with stripped route", () => {
    renderNav(<Probe />);
    click("go-edit");
    expect(text("screen-id")).toBe("task-edit");
    expect(window.location.pathname).toBe("/admin/task-edit/xyz");
    popstateTo("/admin");
    expect(text("screen-id")).toBe("(none)");
  });

  test("popstate leaving the app area → route becomes out-of-app", () => {
    openUrl("/admin/task-list");
    renderNav(<Probe />);
    expect(text("route-defined")).toBe("in");
    popstateTo("/marketing");
    expect(text("route-defined")).toBe("out");
  });
});

function SearchProbe(): React.ReactElement {
  const nav = useNav();
  return (
    <div>
      <span data-testid="filter">{nav.searchParams["filter"] ?? "(none)"}</span>
      <button
        type="button"
        data-testid="set-filter"
        onClick={() => nav.setSearchParams({ filter: "open" })}
      >
        set
      </button>
    </div>
  );
}

describe("useBrowserNavApi({ basePath }) — searchParams orthogonality", () => {
  test("Read: ?filter=open under '/admin/task-list' is read, not affected by basePath", () => {
    openUrl("/admin/task-list?filter=open");
    renderNav(<SearchProbe />);
    expect(text("filter")).toBe("open");
  });

  test("Write: setSearchParams keeps basePath in the URL path", () => {
    openUrl("/admin/task-list");
    renderNav(<SearchProbe />);
    click("set-filter");
    expect(window.location.pathname).toBe("/admin/task-list");
    expect(window.location.search).toBe("?filter=open");
  });
});

function WorkspaceProbe(): React.ReactElement {
  const nav = useNav();
  return (
    <div>
      <span data-testid="workspace-id">{nav.route?.workspaceId ?? "(none)"}</span>
      <span data-testid="screen-id">{nav.route?.screenId ?? "(none)"}</span>
      <span data-testid="href-dispatch">
        {nav.hrefFor({ workspaceId: "dispatch", screenId: "task-list" })}
      </span>
      <button
        type="button"
        data-testid="go-dispatch"
        onClick={() => nav.navigate({ workspaceId: "dispatch", screenId: "task-list" })}
      >
        go
      </button>
    </div>
  );
}

describe("useBrowserNavApi({ basePath, hasWorkspaces })", () => {
  const renderWorkspaces = () =>
    renderNav(<WorkspaceProbe />, { basePath: "/admin", hasWorkspaces: true });

  test("Read: '/admin/dispatch/task-list' → workspaceId='dispatch', screenId='task-list'", () => {
    openUrl("/admin/dispatch/task-list");
    renderWorkspaces();
    expect(text("workspace-id")).toBe("dispatch");
    expect(text("screen-id")).toBe("task-list");
  });

  test("Write: hrefFor with Workspace target prepends basePath BEFORE the Workspace id", () => {
    renderWorkspaces();
    expect(text("href-dispatch")).toBe("/admin/dispatch/task-list");
  });

  test("Write: navigate with Workspace target lands on '/admin/dispatch/task-list'", () => {
    renderWorkspaces();
    click("go-dispatch");
    expect(window.location.pathname).toBe("/admin/dispatch/task-list");
    expect(text("workspace-id")).toBe("dispatch");
    expect(text("screen-id")).toBe("task-list");
  });
});
