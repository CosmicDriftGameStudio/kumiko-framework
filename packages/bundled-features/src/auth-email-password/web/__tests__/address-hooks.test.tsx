import { describe, expect, mock, test } from "bun:test";
import { type NavApi, NavProvider } from "@cosmicdrift/kumiko-renderer";
import { createStubNav } from "@cosmicdrift/kumiko-renderer/testing";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { useUrlToken } from "../auth-form-primitives.tsx";
import {
  isAuthedOnLoginPath,
  useRedirectAuthedFromLogin,
} from "../use-redirect-authed-from-login.ts";
import {
  makeSessionApi,
  openAddress,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

// Mail-link tokens must not linger in browser history or the Referer header.
describe("useUrlToken", () => {
  test.each<[string, string, string | undefined, string, string]>([
    ["reads ?token= and strips only it", "?token=secret&keep=1", undefined, "secret", "?keep=1"],
    ["without a token leaves the address alone", "?keep=1", undefined, "", "?keep=1"],
    ["a given token skips read and strip", "?token=url", "prop", "prop", "?token=url"],
  ])("%s", (_case, search, given, token, searchAfter) => {
    openAddress(`/reset${search}`);
    const { result } = renderHook(() => useUrlToken(given));
    expect(result.current).toBe(token);
    expect(window.location.search).toBe(searchAfter);
  });
});

test.each([
  ["signed in on the login path", true, "/login", true],
  ["signed out on the login path", false, "/login", false],
  ["signed in elsewhere", true, "/app", false],
])("isAuthedOnLoginPath: %s", (_case, authed, path, expected) => {
  expect(isAuthedOnLoginPath(authed, path, "/login")).toBe(expected);
});

const TARGET = { workspaceId: "app", screenId: "dashboard" } as const;

function RedirectProbe(): ReactNode {
  useRedirectAuthedFromLogin({ loginPath: "/login", target: TARGET });
  return null;
}

describe("useRedirectAuthedFromLogin", () => {
  function mountAt(address: string, session = makeSessionApi()) {
    openAddress(address);
    const replace = mock<NavApi["replace"]>(() => {});
    renderWithProviders(
      <NavProvider value={createStubNav({ replace })}>
        <RedirectProbe />
      </NavProvider>,
      { session },
    );
    return replace;
  }

  test("signed in on the login path → replaces it with the target", () => {
    const replace = mountAt("/login");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(TARGET);
  });

  test("signed out → stays", () => {
    expect(mountAt("/login", signedOutSession())).not.toHaveBeenCalled();
  });

  test("going back to the login path redirects again", () => {
    const replace = mountAt("/app/dashboard");
    expect(replace).not.toHaveBeenCalled();
    act(() => {
      openAddress("/login");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(TARGET);
  });
});
