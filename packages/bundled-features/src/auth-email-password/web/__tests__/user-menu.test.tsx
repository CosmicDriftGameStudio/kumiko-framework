import { describe, expect, mock, test } from "bun:test";
import { TokensProvider } from "@cosmicdrift/kumiko-renderer";
import { SidebarProvider, ThemeMenuItem } from "@cosmicdrift/kumiko-renderer/web";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TenantMenuItems } from "../tenant-menu-items.tsx";
import { UserMenu } from "../user-menu.tsx";
import { makeSessionApi, renderWithProviders } from "./test-utils.tsx";

// Radix-DropdownMenu responds to pointerdown — fireEvent.click does not.
// userEvent simulates the complete pointer sequence so Radix opens correctly.
describe("UserMenu", () => {
  test("renders nothing when user is null", () => {
    const session = makeSessionApi({ status: "unauthenticated", user: null });
    const { container } = renderWithProviders(<UserMenu />, { session });
    expect(container.firstChild).toBeNull();
  });
  test("shows displayName + initials when authenticated", () => {
    const session = makeSessionApi({
      user: { id: "u1", email: "alice@example.com", displayName: "Alice Wonder", globalRoles: [] },
    });
    renderWithProviders(<UserMenu />, { session });
    // Avatar = "AW", Display-Name "Alice Wonder"
    screen.getByText("AW");
    screen.getByText("Alice Wonder");
  });
  test("falls back to email-based initials when displayName empty", () => {
    const session = makeSessionApi({
      user: { id: "u1", email: "bob@example.com", displayName: "", globalRoles: [] },
    });
    renderWithProviders(<UserMenu />, { session });
    // Trimming "" leaves displayName empty, so it falls back to the email's first 2 chars.
    screen.getByText("BO");
  });
  test("no displayName → dropdown label shows the email exactly once (not duplicated)", async () => {
    const user = userEvent.setup();
    const session = makeSessionApi({
      user: { id: "u1", email: "bob@example.com", displayName: "", globalRoles: [] },
    });
    renderWithProviders(<UserMenu />, { session });
    await user.click(screen.getByRole("button", { name: /bob@example.com/ }));
    const menu = within(screen.getByRole("menu"));
    // getByText throws if the email appears more than once inside the
    // dropdown panel — displayName falls back to the email, so without the
    // hasName guard the second (redundant) email line would duplicate it.
    menu.getByText("bob@example.com");
  });
  test.each([
    ["several administrations: the open one", ["Home Ltd", "Office GmbH"], "Office GmbH"],
    ["one administration: the address", ["Home Ltd"], "user@example.com"],
    ["an administration without a name: the address", ["Home Ltd", ""], "user@example.com"],
  ])("the sidebar row shows under the name, with %s", (_case, names, subtitle) => {
    const tenants = names.map((name, index) => ({ tenantId: `t-${index}`, name, roles: [] }));
    const session = makeSessionApi({ tenants, activeTenantId: `t-${names.length - 1}` });
    renderWithProviders(
      <SidebarProvider>
        <UserMenu variant="sidebar" />
      </SidebarProvider>,
      { session },
    );
    within(screen.getByRole("button", { name: /Test User/ })).getByText(subtitle);
  });
  test("opens dropdown on click and shows logout button", async () => {
    const user = userEvent.setup();
    const session = makeSessionApi();
    renderWithProviders(<UserMenu />, { session });
    await user.click(screen.getByRole("button", { name: /Test User/ }));
    screen.getByText("Sign out");
    screen.getByText("user@example.com");
  });
  test("logout-click triggers session.logout", async () => {
    const user = userEvent.setup();
    const session = makeSessionApi();
    renderWithProviders(<UserMenu />, { session });
    await user.click(screen.getByRole("button", { name: /Test User/ }));
    await user.click(screen.getByText("Sign out"));
    expect(session.logout).toHaveBeenCalledTimes(1);
  });
  test("logout item carries a locale-independent test id", async () => {
    const user = userEvent.setup();
    const session = makeSessionApi();
    renderWithProviders(<UserMenu />, { session });
    await user.click(screen.getByRole("button", { name: /Test User/ }));
    await user.click(screen.getByTestId("user-menu-logout"));
    expect(session.logout).toHaveBeenCalledTimes(1);
  });
  test("sidebar variant: NavUser-Row shows name + email, dropdown contains logout", async () => {
    const user = userEvent.setup();
    const session = makeSessionApi({
      user: { id: "u1", email: "alice@example.com", displayName: "Alice Wonder", globalRoles: [] },
    });
    renderWithProviders(
      <SidebarProvider>
        <UserMenu variant="sidebar" />
      </SidebarProvider>,
      { session },
    );
    // Unlike the pill, the row displays both the name and email directly.
    screen.getByText("Alice Wonder");
    screen.getByText("alice@example.com");
    await user.click(screen.getByRole("button", { name: /Alice Wonder/ }));
    screen.getByText("Sign out");
  });

  test("sidebar variant: tenant and theme controls live inside the menu, not beside the row", async () => {
    const user = userEvent.setup();
    const switchTenant = mock(async () => {});
    const session = makeSessionApi({
      tenants: [
        { tenantId: "tenant-1", name: "Alpha", roles: ["Admin"] },
        { tenantId: "tenant-2", name: "Beta", roles: ["Admin"] },
      ],
      switchTenant,
    });
    const tokens = {
      tokens: {} as never,
      mode: "light" as const,
      setMode: () => {},
      toggleMode: () => {},
    };
    renderWithProviders(
      <TokensProvider value={tokens}>
        <SidebarProvider>
          <UserMenu variant="sidebar">
            <TenantMenuItems />
            <ThemeMenuItem />
          </UserMenu>
        </SidebarProvider>
      </TokensProvider>,
      { session },
    );
    expect(screen.queryByText("Beta")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Test User/ }));
    await user.click(screen.getByText("Beta"));
    expect(switchTenant).toHaveBeenCalledWith("tenant-2");
    screen.getByText(/theme/);
  });
});
