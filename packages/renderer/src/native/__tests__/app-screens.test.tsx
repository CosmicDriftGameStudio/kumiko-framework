import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext } from "react";
import type { AppSchema } from "../../app/feature-schema.ts";
import { fireEvent, screen } from "../../web/__tests__/test-utils.tsx";
import { fakeDisk, fakeFileStore } from "../outbox/__tests__/fake-file-store.ts";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import { RoutedNavigator } from "../test-setup/routed-navigator-fake.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { renderNative, restoreWindowSizeAfterEach, setWindowSize } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { Pressable, Text } = await import("react-native");
const { useNav } = await import("../../app/nav.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
mockNativeStack();
const { KumikoNativeApp } = await import("../kumiko-native-app.tsx");
type Controls = import("../system-controls.ts").NativeSystemControls;

const SERVER = "https://srv.test";
const NARROW = 400;

const startScreen: CustomScreenDefinition = {
  id: "start",
  type: "custom",
  renderer: {},
  native: "implemented",
};
const SERVER_APP: AppSchema = {
  features: [
    {
      featureName: "field",
      entities: {},
      screens: [startScreen],
      navs: [{ id: "start", label: "Start", screen: "start", order: 1 }],
    },
  ],
};

function NoScreen(): ReactNode {
  return null;
}

function StartPage(): ReactNode {
  const nav = useNav();
  return (
    <Pressable role="button" onPress={() => nav.navigate({ screenId: "report" })}>
      <Text>Open report</Text>
    </Pressable>
  );
}

function ReportPage(): ReactNode {
  return <Text testID="report-page">{useContext(ScreenTitleContext)}</Text>;
}

let fetchSpy: { readonly mockRestore: () => void } | undefined;

beforeAll(() => activateNativeStack({ Navigator: RoutedNavigator, Screen: NoScreen }));
afterAll(deactivateNativeStack);
restoreWindowSizeAfterEach();
afterEach(() => fetchSpy?.mockRestore());

function serverReachable(reachable: boolean): void {
  fetchSpy?.mockRestore();
  const answer = async (input: RequestInfo | URL): Promise<Response> => {
    if (!reachable) throw new TypeError("Network request failed");
    if (String(input) === `${SERVER}/api/schema`) return Response.json(SERVER_APP);
    return Response.json({ isSuccess: true, data: {} });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
}

function openApp(controls: Controls = {}) {
  setWindowSize(NARROW);
  return renderNative(
    <KumikoNativeApp
      serverUrl={SERVER}
      getToken={() => "tok"}
      user={{ id: "u-1", roles: ["Admin"] }}
      onSessionEnded={() => {}}
      locale="en"
      translations={[{ en: { "screen:report.title": "New report" } }]}
      customScreens={{ start: StartPage }}
      appScreens={{ report: ReportPage }}
    />,
    { controls },
  );
}

async function expectReportOpens(): Promise<void> {
  fireEvent.click(await screen.findByText("Start"));
  fireEvent.click(await screen.findByText("Open report"));
  expect((await screen.findByTestId("report-page")).textContent).toBe("New report");
}

describe("screens only the phone app has", () => {
  test("open by navigate, carry their translated title and stay out of the menu", async () => {
    serverReachable(true);
    openApp();
    await screen.findByText("Start");
    expect(screen.queryByText("New report")).toBeNull();
    await expectReportOpens();
  });

  test("open from the stored schema without network and never enter that schema", async () => {
    const disk = fakeDisk();
    serverReachable(true);
    const online = openApp({ fileStore: fakeFileStore(disk) });
    await screen.findByText("Start");
    online.unmount();
    const stored = [...disk.files].filter(([name]) => name.startsWith("app-schema-"));
    expect(stored).toHaveLength(1);
    expect(stored[0]?.[1]).not.toContain("native-app-screens");

    serverReachable(false);
    openApp({ fileStore: fakeFileStore(disk) });
    await expectReportOpens();
  });
});
