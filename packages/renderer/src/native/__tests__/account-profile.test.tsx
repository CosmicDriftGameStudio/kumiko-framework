import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { useOptionalCurrentUser } from "../../current-user.tsx";
import {
  cleanup,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { useAccountProfile } = await import("../account-profile.ts");
const { CurrentUserProvider } = await import("../../current-user.tsx");
type MockDispatcher = ReturnType<typeof createMockDispatcher>;

afterEach(cleanup);

const SIGNED_IN = { id: "u-1", roles: ["admin"] };

function Probe({ dispatcher }: { readonly dispatcher: MockDispatcher }): ReactNode {
  const account = useAccountProfile(dispatcher, SIGNED_IN);
  return (
    <CurrentUserProvider user={account.currentUser}>
      <Shown name={account.user.displayName} email={account.user.email} />
    </CurrentUserProvider>
  );
}

function Shown({ name, email }: { readonly name?: string; readonly email?: string }): ReactNode {
  const current = useOptionalCurrentUser();
  return (
    <div>
      <span data-testid="name">{name ?? "-"}</span>
      <span data-testid="email">{email ?? "-"}</span>
      <span data-testid="zone">{current?.timeZone ?? "-"}</span>
      <span data-testid="current">{current === undefined ? "none" : current.id}</span>
    </div>
  );
}

describe("account profile", () => {
  test("name, email and zone come from user:query:user:me and feed the current user", async () => {
    const dispatcher = createMockDispatcher({
      query: async (qn: string) =>
        qn === "user:query:user:me"
          ? {
              isSuccess: true,
              data: {
                id: "u-1",
                email: "ada@example.test",
                displayName: "Ada Lovelace",
                effectiveTimeZone: "Europe/Berlin",
              },
            }
          : { isSuccess: true, data: {} },
    });
    render(<Probe dispatcher={dispatcher} />);
    await waitFor(() => expect(screen.getByTestId("name").textContent).toBe("Ada Lovelace"));
    expect(screen.getByTestId("email").textContent).toBe("ada@example.test");
    expect(screen.getByTestId("zone").textContent).toBe("Europe/Berlin");
    expect(screen.getByTestId("current").textContent).toBe("u-1");
  });

  test("an app without the query leaves the user as it is, without an error", async () => {
    let asked = false;
    const dispatcher = createMockDispatcher({
      query: async () => {
        asked = true;
        return {
          isSuccess: false,
          error: { code: "not_found", httpStatus: 404, i18nKey: "errors.notFound", message: "no" },
        };
      },
    });
    render(<Probe dispatcher={dispatcher} />);
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.getByTestId("name").textContent).toBe("-");
    expect(screen.getByTestId("current").textContent).toBe("none");
  });

  test("a failing or malformed answer changes nothing", async () => {
    let asked = false;
    const dispatcher = createMockDispatcher({
      query: async () => {
        asked = true;
        return { isSuccess: true, data: { email: 42 } };
      },
    });
    render(<Probe dispatcher={dispatcher} />);
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.getByTestId("email").textContent).toBe("-");
  });
});
