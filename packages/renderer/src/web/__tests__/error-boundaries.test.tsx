import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  ROOT_ERROR_FALLBACK_TEST_ID,
  SCREEN_ERROR_FALLBACK_TEST_ID,
} from "@cosmicdrift/kumiko-types/error-boundary";
import type { PropsWithChildren, ReactNode } from "react";
import { type FeatureSchema, lazyScreen } from "../../index.ts";
import type { CreateKumikoAppOptions } from "../app/create-app.tsx";
import { openApp, openUrl, stopAppAfterEach } from "./_app-boot-stage.tsx";
import { act, click, screen } from "./test-utils.tsx";

const schema: FeatureSchema = {
  featureName: "probe",
  entities: {},
  screens: [
    { id: "boom", type: "custom", renderer: { react: { __component: "Boom" } } },
    { id: "calm", type: "custom", renderer: { react: { __component: "Calm" } } },
  ],
  navs: [],
};

let boomShouldThrow = true;
function Boom(): ReactNode {
  if (boomShouldThrow) throw new Error("broken-in-render");
  return <span data-testid="boom-recovered" />;
}
const Calm = () => <span data-testid="calm-mounted" />;
function ThrowingProvider(): ReactNode {
  throw new Error("broken-provider");
}
const Shell = ({ children }: PropsWithChildren) => (
  <div>
    <nav data-testid="shell-nav">navigation</nav>
    {children}
  </div>
);

const components = { boom: Boom, calm: Calm };
const shown = (testId: string) => screen.queryByTestId(testId) !== null;

/** Opens the screen whose render throws, inside a shell. */
async function openBoom(options: CreateKumikoAppOptions = {}): Promise<HTMLElement> {
  await openApp({
    schema,
    screenQn: "probe:screen:boom",
    shell: Shell,
    clientFeatures: [{ name: "probe", components }],
    ...options,
  });
  return screen.findByTestId(SCREEN_ERROR_FALLBACK_TEST_ID);
}

/** Opens a sound screen under a provider that throws. */
async function openBrokenProvider(): Promise<HTMLElement> {
  await openApp({
    schema,
    screenQn: "probe:screen:calm",
    clientFeatures: [{ name: "probe", components, providers: [ThrowingProvider] }],
  });
  return screen.findByTestId(ROOT_ERROR_FALLBACK_TEST_ID);
}

let consoleError: ReturnType<typeof spyOn<Console, "error">>;
/** Messages of the errors a boundary logged. */
const loggedBy = (boundary: string) =>
  consoleError.mock.calls
    .filter(([label]) => String(label).includes(`${boundary} error boundary`))
    .map(([, error]) => (error instanceof Error ? error.message : error));

let sent: { readonly url: string; readonly body: string }[];
const reports = () =>
  sent.filter(({ url }) => url === "/api/client-errors").map(({ body }) => JSON.parse(body));

stopAppAfterEach();
beforeEach(() => {
  boomShouldThrow = true;
  openUrl("/boom");
  sent = [];
  consoleError = spyOn(console, "error").mockImplementation(() => {});
  const record = async (url: unknown, init?: RequestInit) => {
    sent.push({ url: String(url), body: String(init?.body) });
    return new Response(null, { status: 204 });
  };
  spyOn(globalThis, "fetch").mockImplementation(record as typeof fetch);
});

test("a throwing screen shows a card in the shell, is logged, and recovers on retry", async () => {
  const card = await openBoom();
  expect(card.textContent).toContain("probe:screen:boom");
  expect(card.textContent).toContain("broken-in-render");
  expect(shown("shell-nav")).toBe(true);
  expect(loggedBy("screen")).toEqual(["broken-in-render"]);

  boomShouldThrow = false;
  await click(screen.getByTestId(`${SCREEN_ERROR_FALLBACK_TEST_ID}-reset`));
  expect(shown("boom-recovered")).toBe(true);
  expect(shown(SCREEN_ERROR_FALLBACK_TEST_ID)).toBe(false);
});

test("a screen whose code cannot be loaded reloads the page on retry", async () => {
  const reload = spyOn(window.location, "reload").mockImplementation(() => {});
  const Unloadable = lazyScreen(() => Promise.reject(new Error("chunk-gone")));
  const card = await openBoom({
    clientFeatures: [{ name: "probe", components: { boom: Unloadable } }],
  });
  expect(card.textContent).toContain("chunk-gone");

  await click(screen.getByTestId(`${SCREEN_ERROR_FALLBACK_TEST_ID}-reset`));
  expect(reload).toHaveBeenCalledTimes(1);
});

test("navigating to another screen clears the card", async () => {
  await openBoom();
  act(() => {
    window.history.pushState(null, "", "/calm");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByTestId("calm-mounted");
  expect(shown(SCREEN_ERROR_FALLBACK_TEST_ID)).toBe(false);
  expect(shown("shell-nav")).toBe(true);
});

const nodeEnv = process.env.NODE_ENV;
afterEach(() => setNodeEnv(nodeEnv));
function setNodeEnv(value: string | undefined): void {
  if (value === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = value;
}

test.each([
  ["a production build", "production"],
  ["a bundle without NODE_ENV", undefined],
])("in %s the card names the screen but hides the message", async (_label, value) => {
  setNodeEnv(value);
  const card = await openBoom();
  expect(card.textContent).toContain("probe:screen:boom");
  expect(card.textContent).not.toContain("broken-in-render");
});

test("a screen error is reported once, with the id on the card and for onError", async () => {
  const seen: unknown[] = [];
  const card = await openBoom({
    onError: (error, _info, { errorId }) => seen.push([error.message, errorId]),
  });
  expect(reports()).toEqual([
    expect.objectContaining({
      kind: "render",
      message: "broken-in-render",
      screen: "probe:screen:boom",
      path: "/boom",
    }),
  ]);
  const { errorId } = reports()[0];
  expect(seen).toEqual([["broken-in-render", errorId]]);
  expect(card.textContent).toContain(errorId);
});

test("reportClientErrors=false sends nothing", async () => {
  await openBoom({ reportClientErrors: false });
  expect(reports()).toStrictEqual([]);
});

test("an onError that throws leaves shell and card alone and is logged itself", async () => {
  const card = await openBoom({
    onError: () => {
      throw new Error("broken-telemetry");
    },
  });
  expect(card.textContent).toContain("broken-in-render");
  expect(shown("shell-nav")).toBe(true);
  expect(shown(ROOT_ERROR_FALLBACK_TEST_ID)).toBe(false);
  expect(loggedBy("screen")).toContain("broken-telemetry");
});

test("an error above the screen shows the root card, with an error id to copy", async () => {
  const card = await openBrokenProvider();
  expect(loggedBy("root")).toEqual(["broken-provider"]);
  const { errorId, screen: reportedScreen } = reports()[0];
  expect(reportedScreen).toBeUndefined();
  expect(card.textContent).toContain(errorId);
  await click(screen.getByTestId(`${ROOT_ERROR_FALLBACK_TEST_ID}-copy`));
  expect(await navigator.clipboard.readText()).toBe(errorId);
});
