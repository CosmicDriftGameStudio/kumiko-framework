import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Row, SidebarLookContext } = await import("../home-parts.tsx");

afterEach(cleanup);

function labelClamp(sidebar: boolean): string {
  render(
    <SidebarLookContext value={sidebar}>
      <Row label="Service contracts" testID="row" ruled={false} onPress={() => {}} />
    </SidebarLookContext>,
  );
  const label = screen.getByText("Service contracts");
  return `${label.getAttribute("class")} ${label.getAttribute("style")}`;
}

describe("a sidebar row label", () => {
  test("stays on one line, a plain list row may wrap", () => {
    const inSidebar = labelClamp(true);
    cleanup();
    const inList = labelClamp(false);
    expect(inSidebar).toContain("r-textOverflow");
    expect(inList).not.toContain("r-textOverflow");
  });
});
