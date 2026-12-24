// Radix menus open on pointerdown, which only userEvent sends.

import { describe, expect, test } from "bun:test";
import { TokensProvider } from "@cosmicdrift/kumiko-renderer";
import { defaultTokens, SidebarProvider, ThemeMenuItem } from "@cosmicdrift/kumiko-renderer/web";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { DefaultTopbarActions } from "../default-topbar-actions.tsx";
import { TenantMenuItems } from "../tenant-menu-items.tsx";
import { TenantSwitcher } from "../tenant-switcher.tsx";
import { UserMenu } from "../user-menu.tsx";
import {
  type MakeSessionApiOptions,
  makeSessionApi,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

const OWN_MENU = /Test User/;

const renderAs = (state: MakeSessionApiOptions, ui: ReactNode) =>
  renderWithProviders(<>{ui}</>, { session: makeSessionApi(state) });

const person = (displayName: string, email: string): MakeSessionApiOptions => ({
  user: { id: "u1", email, displayName, globalRoles: [] },
});
const alice = person("Alice Wonder", "alice@example.com");
const bobWithoutName = person("", "bob@example.com");

const openMenu = (name: RegExp) => userEvent.click(screen.getByRole("button", { name }));

function WithTokens({ children }: { readonly children: ReactNode }): ReactNode {
  const tokens = {
    tokens: defaultTokens,
    mode: "light" as const,
    setMode: () => {},
    toggleMode: () => {},
  };
  return <TokensProvider value={tokens}>{children}</TokensProvider>;
}

test.each<[string, ComponentType, MakeSessionApiOptions]>([
  ["UserMenu renders nothing without a user", UserMenu, signedOutSession()],
  ["TenantSwitcher renders nothing without a user", TenantSwitcher, signedOutSession()],
  [
    "TenantSwitcher renders nothing with a single tenant",
    TenantSwitcher,
    { tenants: [{ tenantId: "t1", roles: ["Admin"] }] },
  ],
])("%s", (_case, Menu, state) => {
  expect(renderAs(state, <Menu />).container.firstChild).toBeNull();
});

describe("UserMenu", () => {
  test("shows name and initials", () => {
    renderAs(alice, <UserMenu />);
    screen.getByText("AW");
    screen.getByText("Alice Wonder");
  });

  test("without a display name: initials from the email, which the menu shows once", async () => {
    renderAs(bobWithoutName, <UserMenu />);
    screen.getByText("BO");

    await openMenu(/bob@example.com/);

    // getByText throws on a second match, which an unguarded email line below the name would add.
    within(screen.getByRole("menu")).getByText("bob@example.com");
  });

  test.each<[string, () => HTMLElement]>([
    ["its text", () => screen.getByText("Sign out")],
    ["its locale-independent test id", () => screen.getByTestId("user-menu-logout")],
  ])("opens on click and signs out by %s", async (_case, signOut) => {
    const { session } = renderAs({}, <UserMenu />);
    await openMenu(OWN_MENU);
    screen.getByText("user@example.com");

    await userEvent.click(signOut());

    expect(session.logout).toHaveBeenCalledTimes(1);
  });
});

describe("UserMenu in the sidebar", () => {
  const sidebarMenu = (items?: ReactNode) => (
    <SidebarProvider>
      <UserMenu variant="sidebar">{items}</UserMenu>
    </SidebarProvider>
  );

  test("the row shows name and email, the menu the logout", async () => {
    renderAs(alice, sidebarMenu());
    screen.getByText("Alice Wonder");
    screen.getByText("alice@example.com");

    await openMenu(/Alice Wonder/);

    screen.getByText("Sign out");
  });

  test.each([
    ["several administrations: the open one", ["Home Ltd", "Office GmbH"], "Office GmbH"],
    ["one administration: the address", ["Home Ltd"], "user@example.com"],
    ["an administration without a name: the address", ["Home Ltd", ""], "user@example.com"],
  ])("the row shows under the name, with %s", (_case, names, subtitle) => {
    const tenants = names.map((name, index) => ({ tenantId: `t-${index}`, name, roles: [] }));
    renderAs({ tenants, activeTenantId: `t-${names.length - 1}` }, sidebarMenu());
    within(screen.getByRole("button", { name: OWN_MENU })).getByText(subtitle);
  });

  test("tenant and theme controls live inside the menu, not beside the row", async () => {
    const tenants = [
      { tenantId: "tenant-1", name: "Alpha", roles: ["Admin"] },
      { tenantId: "tenant-2", name: "Beta", roles: ["Admin"] },
    ];
    const items = (
      <>
        <TenantMenuItems />
        <ThemeMenuItem />
      </>
    );
    const { session } = renderAs({ tenants }, <WithTokens>{sidebarMenu(items)}</WithTokens>);
    expect(screen.queryByText("Beta")).toBeNull();

    await openMenu(OWN_MENU);
    await userEvent.click(screen.getByText("Beta"));

    expect(session.switchTenant).toHaveBeenCalledWith("tenant-2");
    screen.getByText(/theme/);
  });
});

describe("TenantSwitcher", () => {
  const twoTenants = {
    activeTenantId: "tenant-a",
    tenants: [
      { tenantId: "tenant-a", roles: ["Admin"] },
      { tenantId: "tenant-b", roles: ["User", "Billing"] },
    ],
  };
  const switcher = <TenantSwitcher tenantName={(id) => `Tenant ${id}`} />;

  async function openSwitcher() {
    const { session } = renderAs(twoTenants, switcher);
    await openMenu(/Tenant tenant-a/);
    return session;
  }

  test("closed, it names the active tenant", () => {
    renderAs(twoTenants, switcher);
    screen.getByText("Tenant tenant-a");
  });

  test("open, it lists all memberships with their roles", async () => {
    await openSwitcher();
    expect(screen.getAllByText("Tenant tenant-a").length).toBeGreaterThan(0);
    screen.getByText("Tenant tenant-b");
    screen.getByText("Admin");
    screen.getByText("User, Billing");
  });

  test("a click on another tenant switches to it", async () => {
    const session = await openSwitcher();
    await userEvent.click(screen.getByText("Tenant tenant-b"));
    expect(session.switchTenant).toHaveBeenCalledWith("tenant-b");
  });

  test("a click on the active tenant switches nothing", async () => {
    const session = await openSwitcher();
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /Tenant tenant-a/ }));
    expect(session.switchTenant).not.toHaveBeenCalled();
  });

  test("without a tenantName prop: the server's name, else its key, never the id", async () => {
    const activeTenantId = "00000000-0000-4000-8000-000000000001";
    const tenants = [
      { tenantId: activeTenantId, roles: ["Admin"], name: "Status", key: "status" },
      { tenantId: "00000000-0000-4000-8000-000000000002", roles: ["Admin"], key: "demo" },
    ];
    renderAs({ activeTenantId, tenants }, <TenantSwitcher />);
    screen.getByText("Status");

    await openMenu(/Status/);

    screen.getByText("demo");
    expect(screen.queryByText("00000000")).toBeNull();
  });
});

describe("DefaultTopbarActions", () => {
  const renderActions = (actions: ReactNode) => renderAs({}, <WithTokens>{actions}</WithTokens>);

  test("shows the user menu, and hands the test id to the theme toggle", () => {
    renderActions(<DefaultTopbarActions themeToggleTestId="theme-toggle" />);
    screen.getByRole("button", { name: OWN_MENU });
    screen.getByTestId("theme-toggle");
  });

  test("userMenu false omits the user menu", () => {
    renderActions(<DefaultTopbarActions userMenu={false} />);
    expect(screen.queryByRole("button", { name: OWN_MENU })).toBeNull();
  });
});
