import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeModal } = await import("../modal.tsx");

afterEach(cleanup);

describe("Modal native", () => {
  test("closed renders nothing", () => {
    render(
      <NativeModal open={false} onOpenChange={() => {}} title="Neuer Eintrag">
        <span>Inhalt</span>
      </NativeModal>,
    );
    expect(screen.queryByText("Neuer Eintrag")).toBeNull();
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("open shows title and children; the close button reports false", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    render(
      <NativeModal open onOpenChange={onOpenChange} title="Neuer Eintrag">
        <span>Inhalt</span>
      </NativeModal>,
    );
    screen.getByText("Neuer Eintrag");
    screen.getByText("Inhalt");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
