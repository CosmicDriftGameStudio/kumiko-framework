import { describe, expect, test } from "bun:test";
import { createContext, type ReactNode, useContext } from "react";
import { createStaticLocaleResolver, useTranslation } from "../../index.ts";
import {
  type CreatePublicSurfaceOptions,
  createPublicSurface,
} from "../app/create-public-surface.tsx";
import { mountRoot, openUrl, startApp, stopAppAfterEach } from "./_app-boot-stage.tsx";
import { createMockDispatcher, screen } from "./test-utils.tsx";

stopAppAfterEach();

const loginRoute = { path: "/login", component: <div data-testid="login">login</div> };
const signupRoute = { path: "/signup", component: <div data-testid="signup">signup</div> };

function openSurface(path: string, options: Partial<CreatePublicSurfaceOptions> = {}) {
  openUrl(path);
  mountRoot();
  return startApp(() =>
    createPublicSurface({ dispatcher: createMockDispatcher(), routes: [loginRoute], ...options }),
  );
}

const Marker = createContext("absent");
function MarkerProvider({ children }: { readonly children: ReactNode }): ReactNode {
  return <Marker.Provider value="present">{children}</Marker.Provider>;
}
function MarkerProbe(): ReactNode {
  return <div data-testid="probe">{useContext(Marker)}</div>;
}
function HideEverythingGate(): ReactNode {
  return <div data-testid="gate-hijack">gate</div>;
}
function Greeting(): ReactNode {
  const t = useTranslation();
  return <p data-testid="greeting">{t("public.greeting")}</p>;
}

describe("createPublicSurface", () => {
  test.each([
    ["the route of the current path", "/login", "login"],
    ["the fallback when no route matches", "/nope", "fallback"],
  ])("renders only %s", async (_name, path, shown) => {
    const fallback = <div data-testid="fallback">fallback</div>;
    await openSurface(path, { routes: [loginRoute, signupRoute], fallback });
    expect(document.body.textContent).toBe(shown);
  });

  test("ignores window.__KUMIKO_SCHEMA__, so no admin topology leaks", async () => {
    const screens = [{ id: "secret-topology", type: "custom" }];
    const admin = { features: [{ featureName: "secret-admin", entities: {}, screens }] };
    Object.assign(window, { __KUMIKO_SCHEMA__: admin });
    await openSurface("/login");
    expect(document.body.textContent).toBe("login");
  });

  test("providers of clientFeatures apply, their gates do not: the surface stays public", async () => {
    await openSurface("/login", {
      clientFeatures: [{ name: "auth", providers: [MarkerProvider], gates: [HideEverythingGate] }],
      routes: [{ path: "/login", component: <MarkerProbe /> }],
    });
    expect(screen.getByTestId("probe").textContent).toBe("present");
    expect(screen.queryByTestId("gate-hijack")).toBeNull();
  });

  test("shell wraps the matched content", async () => {
    await openSurface("/login", {
      shell: ({ children }) => <div data-testid="chrome">{children}</div>,
    });
    expect(screen.getByTestId("chrome").contains(screen.getByTestId("login"))).toBe(true);
  });

  test("formality: formal makes every page of the surface use the -x-formal wording", async () => {
    await openSurface("/", {
      locale: createStaticLocaleResolver({ locale: "de" }),
      clientFeatures: [
        {
          name: "greeting",
          translations: {
            de: { "public.greeting": "Schön, dass du da bist" },
            "de-x-formal": { "public.greeting": "Schön, dass Sie da sind" },
          },
        },
      ],
      formality: "formal",
      routes: [{ path: "/", component: <Greeting /> }],
    });
    expect(screen.getByTestId("greeting").textContent).toBe("Schön, dass Sie da sind");
  });

  test("missing #root → throws with a helpful message", () => {
    const start = () => createPublicSurface({ dispatcher: createMockDispatcher(), routes: [] });
    expect(start).toThrow(/#root not found/);
  });
});
