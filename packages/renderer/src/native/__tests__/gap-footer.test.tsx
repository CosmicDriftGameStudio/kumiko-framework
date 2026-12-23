import { afterEach, describe, expect, test } from "bun:test";
import { createStubNav } from "../../testing.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NavProvider } = await import("../../app/nav.tsx");
const { GapFooter } = await import("../gap-footer.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

afterEach(cleanup);

const nav = createStubNav({ route: { screenId: "incidents" } });

describe("GapFooter", () => {
  test("is not drawn while the screen has no gaps", () => {
    render(
      <GapBoardContext value={createGapBoard()}>
        <NavProvider value={nav}>
          <GapFooter />
        </NavProvider>
      </GapBoardContext>,
    );
    expect(screen.queryByTestId("gaps-footer")).toBeNull();
  });
});
