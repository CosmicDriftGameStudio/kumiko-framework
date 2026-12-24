// Browser navigation: path parsing, useBrowserNavApi against window.location/history with a base path
// or workspaces, search params, KumikoLink. The base-path rows double as the recipe for mounting an
// app under a prefix.

import { describe, expect, test } from "bun:test";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  formatPath,
  listFilterUrlKey,
  type NavApi,
  NavProvider,
  parsePath,
  useListUrlState,
} from "../../index.ts";
import { KumikoLink, useBrowserNavApi } from "../app/nav.tsx";

type Route = ReturnType<typeof parsePath>;
type NavOptions = NonNullable<Parameters<typeof useBrowserNavApi>[0]>;

const LIST = { screenId: "task-list" };
const EDIT = { screenId: "task-edit", entityId: "xyz" };

// The test DOM shares window.history between tests, so every test sets its own URL.
const openUrl = (url: string) => window.history.replaceState(null, "", url);
const currentUrl = () => window.location.pathname + window.location.search;

/** The nav API of an app opened at this URL; `entriesAdded` counts history entries since then. */
function navAt(url: string, options?: NavOptions) {
  openUrl(url);
  const lengthAtStart = window.history.length;
  const { result } = renderHook(() => useBrowserNavApi(options));
  return {
    nav: () => result.current,
    run: (step: (nav: NavApi) => void) => act(() => step(result.current)),
    entriesAdded: () => window.history.length - lengthAtStart,
  };
}

describe("parsePath", () => {
  test.each<[string, string, boolean, Route]>([
    ["empty path", "/", false, undefined],
    ["/<screenId>", "/task-list", false, LIST],
    ["/<screenId>/<entityId>", "/task-edit/xyz", false, EDIT],
    ["trailing slash is tolerated", "/task-list/", false, LIST],
    ["additional segments are ignored", "/task-edit/xyz/extra/segments", false, EDIT],
    ["workspace mode", "/admin/task-list", true, { workspaceId: "admin", ...LIST }],
    ["workspace, entityId", "/admin/task-edit/xyz", true, { workspaceId: "admin", ...EDIT }],
    ["workspace without screen", "/admin", true, { workspaceId: "admin", screenId: "" }],
    ["workspace mode: / → undefined too", "/", true, undefined],
  ])("%s (%s)", (_name, path, workspaceMode, expected) => {
    expect(parsePath(path, workspaceMode)).toEqual(expected);
  });
});

describe("formatPath", () => {
  test.each<[Parameters<typeof formatPath>[0], string]>([
    [LIST, "/task-list"],
    [EDIT, "/task-edit/xyz"],
    [{ workspaceId: "admin", ...LIST }, "/admin/task-list"],
    [{ workspaceId: "dispatch", ...EDIT }, "/dispatch/task-edit/xyz"],
  ])("%o → %s", (route, path) => {
    expect(formatPath(route)).toBe(path);
  });
});

const ADMIN = { basePath: "/admin" };
const WORKSPACES = { hasWorkspaces: true };
const ADMIN_WORKSPACES = { ...ADMIN, ...WORKSPACES };

describe("useBrowserNavApi reads the route from the URL", () => {
  test.each<[string, string, NavOptions, Route]>([
    ["no options", "/task-list", {}, LIST],
    ["basePath is stripped", "/admin/task-list", ADMIN, LIST],
    ["exactly the basePath: no screen", "/admin", ADMIN, undefined],
    ["outside the basePath: no route, no redirect", "/marketing/foo", ADMIN, undefined],
    ["basePath ends at a segment boundary", "/administrator/dashboard", ADMIN, undefined],
    ["basePath with trailing slash", "/admin/task-list", { basePath: "/admin/" }, LIST],
    ["basePath without leading slash", "/admin/task-list", { basePath: "admin" }, LIST],
    ["basePath '/' is no basePath", "/task-list", { basePath: "/" }, LIST],
    [
      "workspace behind the basePath",
      "/admin/dispatch/task-list",
      ADMIN_WORKSPACES,
      { workspaceId: "dispatch", ...LIST },
    ],
  ])("%s (%s)", (_name, url, options, route) => {
    const { nav } = navAt(url, options);
    expect(nav().route).toEqual(route);
    expect(currentUrl()).toBe(url);
  });

  test.each<[string, string, NavOptions, Route, Route]>([
    ["/task-list", "/", {}, LIST, undefined],
    ["/", "/task-list", {}, undefined, LIST],
    ["/admin/task-edit/xyz", "/admin", ADMIN, EDIT, undefined],
    ["/admin/task-list", "/marketing", ADMIN, LIST, undefined],
  ])("browser back from %s to %s re-renders", (from, to, options, before, after) => {
    const { nav, run } = navAt(from, options);
    expect(nav().route).toEqual(before);
    // back() does not always fire popstate synchronously, so the test does what the browser would.
    run(() => {
      openUrl(to);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(nav().route).toEqual(after);
  });
});

const targetCases: [string, string, NavOptions, NonNullable<Route>, string, Route][] = [
  ["list", "/", {}, LIST, "/task-list", LIST],
  ["record", "/", {}, EDIT, "/task-edit/xyz", EDIT],
  ["basePath, list", "/", ADMIN, LIST, "/admin/task-list", LIST],
  ["basePath, record", "/", ADMIN, EDIT, "/admin/task-edit/xyz", EDIT],
  ["basePath, from a record", "/admin/task-edit/xyz", ADMIN, LIST, "/admin/task-list", LIST],
  ["basePath '/'", "/task-list", { basePath: "/" }, EDIT, "/task-edit/xyz", EDIT],
  [
    "basePath stands before the workspace",
    "/",
    ADMIN_WORKSPACES,
    { workspaceId: "dispatch", ...LIST },
    "/admin/dispatch/task-list",
    { workspaceId: "dispatch", ...LIST },
  ],
  // A target without workspaceId once left the workspace: the screen was then read as a workspace
  // id, the shell fell back to its default screen and edit and toolbar actions seemed dead.
  [
    "record stays in the workspace",
    "/admin/component-list",
    WORKSPACES,
    EDIT,
    "/admin/task-edit/xyz",
    { workspaceId: "admin", ...EDIT },
  ],
  [
    "screen stays in the workspace",
    "/admin/component-list",
    WORKSPACES,
    LIST,
    "/admin/task-list",
    { workspaceId: "admin", ...LIST },
  ],
  [
    "an explicit workspace wins",
    "/admin/component-list",
    WORKSPACES,
    { workspaceId: "visual", screenId: "tree" },
    "/visual/tree",
    { workspaceId: "visual", screenId: "tree" },
  ],
  [
    "no workspace to inherit: flat, the shell resolves the default",
    "/",
    WORKSPACES,
    LIST,
    "/task-list",
    { workspaceId: "task-list", screenId: "" },
  ],
];

describe.each([
  ["navigate", 1],
  ["replace", 0],
] as const)(
  "useBrowserNavApi %s adds %i history entries and goes where hrefFor points",
  (method, entries) => {
    test.each(targetCases)("%s", (_name, from, options, target, path, route) => {
      const { nav, run, entriesAdded } = navAt(from, options);
      expect(nav().hrefFor(target)).toBe(path);
      run((api) => api[method](target));
      expect(currentUrl()).toBe(path);
      expect(nav().route).toEqual(route);
      expect(entriesAdded()).toBe(entries);
    });
  },
);

describe("useBrowserNavApi searchParams", () => {
  test.each<[string, NavOptions, Record<string, string>]>([
    ["/orders?o.sort=createdAt&o.dir=desc", {}, { "o.sort": "createdAt", "o.dir": "desc" }],
    ["/orders", {}, {}],
    ["/admin/task-list?filter=open", ADMIN, { filter: "open" }],
  ])("%s is read as a plain record", (url, options, expected) => {
    expect(navAt(url, options).nav().searchParams).toEqual(expected);
  });

  test.each<[string, string, Record<string, string | null>, string]>([
    ["writes", "/orders", { "o.sort": "name", "o.dir": "asc" }, "/orders?o.sort=name&o.dir=asc"],
    [
      "null removes a key",
      "/orders?o.sort=name&o.dir=asc",
      { "o.dir": null },
      "/orders?o.sort=name",
    ],
    [
      "several keys in one call",
      "/orders?o.page=5",
      { "o.sort": "createdAt", "o.dir": "desc", "o.page": null },
      "/orders?o.sort=createdAt&o.dir=desc",
    ],
    ["keeps the basePath", "/admin/task-list", { filter: "open" }, "/admin/task-list?filter=open"],
  ])("setSearchParams %s without a history entry", (_name, url, params, expected) => {
    const { nav, run, entriesAdded } = navAt(url, url.startsWith("/admin") ? ADMIN : {});
    run((api) => api.setSearchParams(params));
    expect(currentUrl()).toBe(expected);
    expect(entriesAdded()).toBe(0);
    expect(nav().searchParams).toEqual(
      Object.fromEntries(new URL(expected, "http://localhost").searchParams),
    );
  });

  const composer = { screenId: "composer", entityId: "v1" };

  test("navigate pushes path and query as one history entry", () => {
    const { nav, run, entriesAdded } = navAt("/orders?o.page=2");
    const searchParams = { channel: "instagram", tab: "photos" };
    run((api) => api.navigate(composer, { searchParams }));
    expect(currentUrl()).toBe("/composer/v1?channel=instagram&tab=photos");
    expect(entriesAdded()).toBe(1);
    expect(nav().searchParams).toEqual(searchParams);
  });

  test("same path with different params pushes, identical URL does not", () => {
    const { run, entriesAdded } = navAt("/composer/v1?channel=instagram");
    run((api) => api.navigate(composer, { searchParams: { channel: "instagram" } }));
    expect(entriesAdded()).toBe(0);
    run((api) => api.navigate(composer, { searchParams: { channel: "facebook" } }));
    expect(currentUrl()).toBe("/composer/v1?channel=facebook");
    expect(entriesAdded()).toBe(1);
  });

  test("without searchParams the target starts with an empty query", () => {
    const { run } = navAt("/orders?o.page=2");
    run((api) => api.navigate({ screenId: "customers" }));
    expect(currentUrl()).toBe("/customers");
  });

  test("navigating to the current path keeps the query, searchParams {} clears it", () => {
    const { run, entriesAdded } = navAt("/orders?o.f.status=open");
    run((api) => api.navigate({ screenId: "orders" }));
    expect(currentUrl()).toBe("/orders?o.f.status=open");
    expect(entriesAdded()).toBe(0);
    run((api) => api.navigate({ screenId: "orders" }, { searchParams: {} }));
    expect(currentUrl()).toBe("/orders");
    expect(entriesAdded()).toBe(1);
  });

  test("replace and hrefFor take the same searchParams", () => {
    const { nav, run, entriesAdded } = navAt("/orders");
    const target = { screenId: "customers" };
    expect(nav().hrefFor(target, { searchParams: { q: "a b" } })).toBe("/customers?q=a+b");
    run((api) => api.replace(target, { searchParams: { q: "acme" } }));
    expect(currentUrl()).toBe("/customers?q=acme");
    expect(entriesAdded()).toBe(0);
  });
});

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  return <NavProvider value={useBrowserNavApi()}>{children}</NavProvider>;
}

function BrowserNavUnderAdmin({ children }: { readonly children: ReactNode }): ReactNode {
  return <NavProvider value={useBrowserNavApi(ADMIN)}>{children}</NavProvider>;
}

test("a filter passed as searchParams is the target list's active filter", () => {
  openUrl("/orders");
  const { result } = renderHook(
    () => ({ nav: useBrowserNavApi(), list: useListUrlState("tasks") }),
    { wrapper: BrowserNav },
  );
  const searchParams = { [listFilterUrlKey("tasks", "status")]: "open,blocked" };
  act(() => result.current.nav.navigate({ screenId: "tasks" }, { searchParams }));
  expect(window.location.search).toBe("?tasks.f.status=open%2Cblocked");
  expect(result.current.list.filters).toEqual({ status: ["open", "blocked"] });
});

describe("KumikoLink", () => {
  function renderLink(wrapper = BrowserNav) {
    openUrl("/");
    render(<KumikoLink to={EDIT}>Edit</KumikoLink>, { wrapper });
    return screen.getByText("Edit");
  }

  test.each([
    ["at the root", BrowserNav, "/task-edit/xyz"],
    ["under a basePath", BrowserNavUnderAdmin, "/admin/task-edit/xyz"],
  ])("renders <a> with the correct href %s", (_name, wrapper, href) => {
    const anchor = renderLink(wrapper);
    expect(anchor.tagName).toBe("A");
    expect(anchor.getAttribute("href")).toBe(href);
  });

  test("a left click navigates inside the app instead of reloading", () => {
    const anchor = renderLink();
    expect(fireEvent.click(anchor, { button: 0 })).toBe(false);
    expect(window.location.pathname).toBe("/task-edit/xyz");
  });

  test("a meta click is left to the browser, which opens a new tab", () => {
    const anchor = renderLink();
    let preventedByLink: boolean | undefined;
    document.addEventListener(
      "click",
      (event) => {
        preventedByLink = event.defaultPrevented;
        event.preventDefault(); // keeps the test DOM from navigating
      },
      { once: true },
    );
    fireEvent.click(anchor, { button: 0, metaKey: true });
    expect(preventedByLink).toBe(false);
    expect(window.location.pathname).toBe("/");
  });
});
