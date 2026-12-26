import { afterEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TokenCreated } from "../token-created.tsx";
import { mount } from "./stage.tsx";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(): void {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async () => {} },
    configurable: true,
  });
}

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
});

const copyIn = async (testId: string): Promise<void> => {
  fireEvent.click(within(screen.getByTestId(testId)).getByRole("button", { name: /copy/i }));
  await waitFor(() =>
    expect(screen.getByTestId(testId).querySelector("[data-copied]")).not.toBeNull(),
  );
};

const CREATED = {
  token: "kpat_secret",
  expiresAt: "2027-03-25T10:00:00Z",
  kind: "api",
  apiOrigin: "https://app.example",
  exampleQuery: "app:query:incident:list",
} as const;

function renderCreated() {
  stubClipboard();
  const onDone = mock();
  mount(<TokenCreated created={CREATED} onDone={onDone} />);
  return onDone;
}

describe("TokenCreated", () => {
  test("asks before closing while only the address was copied", async () => {
    const onDone = renderCreated();
    expect(screen.getByTestId("token-created-address").textContent).toContain(
      "https://app.example/api",
    );

    await copyIn("token-created-address");
    fireEvent.click(screen.getByTestId("token-created-done"));
    const question = await screen.findByTestId("leave-guard-dialog");
    expect(question.textContent).toContain("Have you saved the token?");
    expect(onDone).not.toHaveBeenCalled();
  });

  test("closes without asking once the token itself was copied", async () => {
    const onDone = renderCreated();
    await copyIn("token-created-secret");
    fireEvent.click(screen.getByTestId("token-created-done"));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("leave-guard-dialog")).toBeNull();
  });
});
