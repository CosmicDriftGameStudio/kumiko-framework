// "View" on a removed file: the app loads it with the session headers and shows it in the system viewer.

import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeLink } = await import("../link.tsx");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");

afterEach(cleanup);

describe("NativeLink with opensFile", () => {
  test("opens the file through the system viewer instead of navigating", async () => {
    const openFile = mock(async (_file: unknown) => {});
    render(
      <SystemControlsContext value={{ openFile }}>
        <NativeFileServerContext
          value={{
            upload: async () => "",
            fileUrl: () => undefined,
            serverUrl: (path) => `https://srv.test${path}`,
            headers: () => ({ Authorization: "Bearer test" }),
            fileMeta: async () => null,
          }}
        >
          <NativeLink
            href="/api/files/f1/deleted"
            opensFile={{ name: "offer.pdf", mimeType: "application/pdf" }}
          >
            View
          </NativeLink>
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
    await userEvent.setup().click(screen.getByText("View"));

    expect(openFile.mock.calls).toEqual([
      [
        {
          url: "https://srv.test/api/files/f1/deleted",
          headers: { Authorization: "Bearer test" },
          name: "offer.pdf",
          mimeType: "application/pdf",
        },
      ],
    ]);
  });

  test("is disabled where the app cannot open files", async () => {
    render(
      <NativeLink
        href="/api/files/f1/deleted"
        opensFile={{ name: "offer.pdf", mimeType: "application/pdf" }}
      >
        View
      </NativeLink>,
    );

    expect(screen.getByRole("link").getAttribute("aria-disabled")).toBe("true");
  });
});
