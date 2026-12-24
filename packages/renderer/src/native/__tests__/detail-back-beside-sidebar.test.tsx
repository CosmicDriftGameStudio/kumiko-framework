import { describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  NARROW,
  onRoutedStack,
  openShell,
  type PushedPage,
  pushPage,
  type ShellOptions,
  StandInSplit,
  setSystemSidebarVisible,
  topPageOptions,
} from "./_shell-stage.tsx";

onRoutedStack();

const NOTES: PushedPage = { screenId: "notes" };

async function openStartPage(options: ShellOptions = {}): Promise<void> {
  openShell(options);
  await screen.findByText("Ticket one");
}

const backArrowIsHidden = () =>
  waitFor(() => expect(topPageOptions().headerBackVisible).toBe(false));
const backArrowIsShown = () =>
  waitFor(() => expect(topPageOptions().headerBackVisible).not.toBe(false));

describe("back arrow of the detail column", () => {
  test("a page the sidebar lists has no back arrow while the sidebar is shown", async () => {
    await openStartPage();
    pushPage(NOTES);
    await screen.findByText("Note one");
    expect(topPageOptions().headerBackVisible).toBe(false);
  });

  type Kept = {
    readonly name: string;
    readonly pages: PushedPage[];
    readonly shell?: ShellOptions;
  };
  const filtered = { status: "open" };
  const kept: Kept[] = [
    { name: "a deeper page the sidebar does not list", pages: [{ screenId: "archive" }] },
    { name: "a filtered listed page", pages: [{ ...NOTES, searchParams: filtered }] },
    { name: "a record page of a listed screen", pages: [{ ...NOTES, entityId: "n1" }] },
    {
      name: "a screen hidden from the menu",
      pages: [NOTES],
      shell: { hiddenScreens: ["ops:screen:notes"] },
    },
    {
      name: "a listed page above a record page",
      pages: [{ screenId: "tickets", entityId: "t1" }, NOTES],
    },
    {
      name: "a listed page above a filtered one",
      pages: [{ screenId: "tickets", searchParams: filtered }, NOTES],
    },
  ];
  test.each(kept)("$name keeps the back arrow", async ({ pages, shell }) => {
    await openStartPage(shell);
    for (const page of pages) pushPage(page);
    await screen.findByText("Note one");
    expect(topPageOptions().headerBackVisible).not.toBe(false);
  });

  test("the narrow layout keeps the back arrow", async () => {
    openShell({ width: NARROW });
    pushPage(NOTES);
    await screen.findByText("Note one");
    expect(topPageOptions().headerBackVisible).not.toBe(false);
  });

  test("a folded sidebar brings the back arrow back", async () => {
    await openStartPage();
    pushPage(NOTES);
    await screen.findByText("Note one");
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    await backArrowIsShown();
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    await backArrowIsHidden();
  });

  test("a system sidebar that folds away brings the back arrow back", async () => {
    await openStartPage({ controls: { Split: StandInSplit } });
    pushPage(NOTES);
    await backArrowIsHidden();
    setSystemSidebarVisible(false);
    await backArrowIsShown();
    setSystemSidebarVisible(true);
    await backArrowIsHidden();
  });
});

describe("account page and its password page", () => {
  const withPasswordPage: ShellOptions = { accountActions: { resetPassword: true } };
  const openPasswordPage = async () => {
    fireEvent.click(await screen.findByTestId("account-change-password"));
    await screen.findByTestId("change-password-page");
  };

  // The password subpages reuse the account page's header back as their only way out.
  test("the account page keeps the arrow, the sidebar row breaks the mail after @", async () => {
    await openStartPage();
    pushPage({ screenId: "__account" });
    await screen.findByText("ada@example.test");
    expect(screen.getByTestId("account-row").textContent).toContain("ada@\u200Bexample.test");
    expect(topPageOptions().headerBackVisible).not.toBe(false);
  });

  test("the password page under the account row keeps a way back", async () => {
    await openStartPage(withPasswordPage);
    fireEvent.click(screen.getByTestId("account-row"));
    await openPasswordPage();
    fireEvent.click(screen.getByTestId("change-password-back"));
    await screen.findByTestId("account-change-password");
    expect(screen.queryByTestId("change-password-page")).toBeNull();
  });

  test("the password page above a page below relies on the header arrow alone", async () => {
    await openStartPage(withPasswordPage);
    pushPage({ screenId: "__account" });
    await openPasswordPage();
    expect(topPageOptions().headerBackVisible).not.toBe(false);
    expect(screen.queryByTestId("change-password-back")).toBeNull();
  });
});
