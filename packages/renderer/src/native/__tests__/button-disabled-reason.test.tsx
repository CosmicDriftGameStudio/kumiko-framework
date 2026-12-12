import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeButton } = await import("../button.tsx");

afterEach(cleanup);

describe("NativeButton disabledReason", () => {
  test("a disabled button names its reason in a line below it", () => {
    render(
      <NativeButton disabled disabledReason="Limit reached">
        New
      </NativeButton>,
    );
    screen.getByText("Limit reached");
  });

  test("an enabled button shows no reason", () => {
    render(<NativeButton disabledReason="Limit reached">New</NativeButton>);
    expect(screen.queryByText("Limit reached")).toBeNull();
  });
});
