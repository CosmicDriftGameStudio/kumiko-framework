import { describe, expect, test } from "bun:test";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { DashboardHeaderNavigation } from "../dashboard-header-navigation.tsx";

describe("DashboardHeaderNavigation", () => {
  test("a record-less navigate action renders locked with its reason as tooltip", () => {
    render(
      <DashboardHeaderNavigation
        featureName="demo"
        screenId="overview"
        refetchAll={async () => {}}
        translate={(key) => `t(${key})`}
        actions={[
          {
            kind: "navigate",
            id: "upgrade",
            label: "actions.upgrade",
            screen: "plans",
            disabled: true,
            disabledReason: "reasons.alreadyTop",
          },
        ]}
      />,
    );

    expect(screen.getByTestId("dashboard-overview-navigation").textContent).toContain(
      "t(actions.upgrade)",
    );
    const button = screen.getByRole("button", { name: /t\(actions\.upgrade\)/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.closest("[title]")?.getAttribute("title") ?? button.getAttribute("title")).toBe(
      "t(reasons.alreadyTop)",
    );
  });
});
