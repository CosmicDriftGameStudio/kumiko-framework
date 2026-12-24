// The real navigation on window.location: a test starts at a URL and asserts where the user lands.

import { afterEach } from "bun:test";
import type { ReactNode } from "react";
import { DashboardBodyProvider, NavProvider } from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";

/** Call once per file: the URL is the browser's, not the test's. */
export const resetUrlAfterEach = () => afterEach(() => goTo("/"));

export const goTo = (url: string) => window.history.replaceState(null, "", url);
export const path = () => window.location.pathname;
export const param = (name: string) => new URLSearchParams(window.location.search).get(name);

export function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <NavProvider value={useBrowserNavApi()}>
      <DashboardBodyProvider value={WebDashboardBody}>{children}</DashboardBodyProvider>
    </NavProvider>
  );
}
