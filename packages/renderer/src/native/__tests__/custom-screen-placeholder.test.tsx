import { afterEach, describe, expect, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Linking } = await import("react-native");
const { createCustomScreenPlaceholder } = await import("../placeholders.tsx");

afterEach(cleanup);

describe("custom screen placeholder", () => {
  test("the button opens the web address of the screen", async () => {
    const user = userEvent.setup();
    const open = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const Missing = createCustomScreenPlaceholder(
      "invoice-print",
      "https://app.example.test/invoice-print",
    );
    render(<Missing />);
    screen.getByText("Only available on the web");
    await user.click(screen.getByRole("button", { name: "Open on the web" }));
    expect(open).toHaveBeenCalledWith("https://app.example.test/invoice-print");
    open.mockRestore();
  });

  test("without a web address there is no button", () => {
    const Missing = createCustomScreenPlaceholder("invoice-print");
    render(<Missing />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
